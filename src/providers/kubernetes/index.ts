import { spawn } from 'node:child_process';
import type { Computer, ConnectedCli, Workspace } from '../../ports/computer.ts';
import { threadIdentity } from '../../ports/thread-identity.ts';
import { createBridgeComputer } from '../container-browser/client.ts';
import { browserNamespace } from '../container-browser/index.ts';
import { createCommandWorkspace, retryStop, type CommandInput } from '../docker/index.ts';
import {
  botAccount,
  botEnvironment,
  botGroup,
  connectedUser,
  pruneWorkspaceToolOutputs,
  retireWorkspaceBot,
  runUserCommand,
  unmappedBotUser,
  workspaceCommandProgram,
  type BotAccount,
  type WorkspaceMaintenanceLauncher,
} from '../docker/command.ts';
import { serviceEnvironment } from '../process.ts';

function exec(namespace: string, pod: string, args: string[]) {
  if (!/^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/.test(namespace))
    throw new Error('NOD_KUBERNETES_NAMESPACE must identify a Kubernetes namespace.');
  return spawn(
    'kubectl',
    ['--namespace', namespace, 'exec', '-i', pod, '--container', 'runtime', '--', ...args],
    {
      env: {
        ...serviceEnvironment(),
        KUBECONFIG: process.env.KUBECONFIG,
        KUBERNETES_SERVICE_HOST: process.env.KUBERNETES_SERVICE_HOST,
        KUBERNETES_SERVICE_PORT: process.env.KUBERNETES_SERVICE_PORT,
      },
      shell: false,
    },
  );
}

export function createKubernetesWorkspace(options: {
  namespace: string;
  workspaceRoot: string;
  replaceBotUser?(bot: BotAccount): Promise<number>;
}): Workspace {
  const launch = (id?: string, cli?: ConnectedCli, owner?: BotAccount) => {
    const bot = !cli && owner ? botAccount(owner) : undefined;
    if (bot && !id) throw new Error('A bot command needs its task.');
    const environment = bot
      ? botEnvironment(`/workspace/${threadIdentity(id!)}/bots/${bot.id}/.home`)
      : [
          'HOME=/home/node',
          'PATH=/opt/nod-artifacts/bin:/home/node/.local/bin:/usr/local/bin:/usr/bin:/bin',
          'NPM_CONFIG_PREFIX=/home/node/.local',
          'PIPX_HOME=/home/node/.local/pipx',
          'PIPX_BIN_DIR=/home/node/.local/bin',
        ];
    return (workdir: string) => () =>
      exec(options.namespace, 'nod-workspace-0', [
        '/usr/bin/setpriv',
        '--reuid',
        String(cli ? connectedUser(cli) : bot ? bot.uid : 1000),
        '--regid',
        String(cli ? 1002 : bot ? botGroup : 1000),
        '--clear-groups',
        '--no-new-privs',
        '--bounding-set=-all',
        '/usr/bin/env',
        '-i',
        'LANG=C.UTF-8',
        ...environment,
        '/bin/sh',
        '-c',
        'cd "$1" && shift && exec "$@"',
        'nod-command',
        workdir,
        '/usr/bin/python3',
        '-I',
        '-u',
        '-c',
        workspaceCommandProgram,
      ]);
  };
  const run = (id: string, args: string[], input: CommandInput & { cli?: ConnectedCli }) =>
    runUserCommand(
      { ...input, threadId: id, args, transportGraceMs: 10_000 },
      launch(id, input.cli, input.bot),
    ).catch((error: unknown) => {
      retryStop(error);
      throw error;
    });
  const maintain: WorkspaceMaintenanceLauncher = (owner) =>
    launch(owner?.threadId, undefined, owner?.bot)('/var/tmp');
  return createCommandWorkspace({
    workspaceRoot: options.workspaceRoot,
    instructions:
      'Your Linux workspace runs in a Kubernetes pod. Network access follows the deployment’s egress policy. Node, Python, pipx, git, curl, ripgrep, jq, ffmpeg, yt-dlp, PDF tools, Tesseract OCR and LibreOffice are installed. Install trusted tools with pip, npm or pipx; /home/node persists across tasks and restarts. A connected app CLI runs from its own sealed installation, never from this workspace. You run as an unprivileged user without sudo or a graphical display. Keep outputs in this workspace, not on the user’s device.',
    runCommand: run,
    runConnectedCommand: run,
    retireBot: (id, bot) =>
      retireWorkspaceBot({
        threadId: id,
        bot,
        launch: maintain,
      }),
    replaceBotUser: async (_id, bot) =>
      options.replaceBotUser && (await unmappedBotUser(maintain, bot.uid))
        ? options.replaceBotUser(bot)
        : undefined,
    pruneToolOutputs: async (maxAgeMs, pruneOptions) =>
      pruneWorkspaceToolOutputs({
        ...pruneOptions,
        maxAgeMs: typeof maxAgeMs === 'function' ? await maxAgeMs() : maxAgeMs,
        launch: maintain,
      }),
  });
}

export function createKubernetesComputer(options: {
  namespace: string;
  dataRoot: string;
}): Computer {
  return createBridgeComputer({
    namespace: browserNamespace(options.dataRoot),
    launch: () => exec(options.namespace, 'nod-browser-0', ['node', '/app/bridge.mjs']),
  });
}
