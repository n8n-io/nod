import { createChatVerification } from './chat-verification.ts';
import { createChromeBrowser } from './chrome-browser.ts';
import { createComputerUse } from './computer-use.ts';
import { ownerId, dataRoot, publicOrigin, desktopMode } from './config.ts';
import { pool } from './db.ts';
import { createDiscoveredConnections } from './discovered-connections.ts';
import { refresh } from './events.ts';
import { createIntegrations } from './integrations.ts';
import { cachedIcons } from './link-previews.ts';
import { createLocalFiles } from './local-files.ts';
import { lockProactivity } from './locks.ts';
import { isQuietTime } from './preferences.ts';
import { createScheduleIdeas } from './schedule-ideas.ts';
import { activeThread, resumeAfterConnection, abortTurns, turnWorkspaceDir } from './thread.ts';
import { createAppGrantVault } from './vault-app-grants.ts';
import { createVault } from './vault.ts';
import { randomUUID } from 'node:crypto';
import { join, posix } from 'node:path';
import type { ApplicationServices } from './application-services.ts';
import type { createWritingStyleLearning } from './writing-style.ts';

type DiscoveredOptions = Parameters<typeof createDiscoveredConnections>[1];
type AppConnectionServices = Pick<
  ApplicationServices,
  | 'options'
  | 'adapters'
  | 'workspace'
  | 'captureAnalytics'
  | 'ledger'
  | 'speechPreferences'
  | 'mailCheck'
  | 'admission'
  | 'analytics'
  | 'triage'
  | 'memory'
  | 'computer'
  | 'communication'
> & {
  analyticsConsent: NonNullable<DiscoveredOptions['analyticsConsent']>;
  writingStyle: ReturnType<typeof createWritingStyleLearning>;
  curator: ReturnType<ApplicationServices['ledger']['curator']>;
  closing: AbortController;
  discoveredAccess(): Pick<DiscoveredOptions, 'transport' | 'oauth' | 'local'>;
  getProactivity(): ApplicationServices['proactivity'];
  getVaultAccess(): ApplicationServices['vaultAccess'];
  getPayments(): ApplicationServices['payments'];
};

export async function createAppConnections(services: AppConnectionServices) {
  const {
    options,
    adapters,
    workspace,
    captureAnalytics,
    ledger,
    speechPreferences,
    mailCheck,
    admission,
    analytics,
    triage,
    memory,
    computer,
    communication,
    analyticsConsent,
    writingStyle,
    curator,
    closing,
    discoveredAccess,
    getProactivity,
    getVaultAccess,
    getPayments,
  } = services;
  options.starting?.('apps');
  const grantVault = await createAppGrantVault(pool, {
    ownerId,
    keyStore: adapters.keyStore,
  });
  const runConnectedCli: Parameters<typeof createDiscoveredConnections>[1]['runCli'] =
    workspace.connectedCliAvailable
      ? async (threadId, cli, args, environment, timeoutSeconds, signal) => {
          const session = workspace.open({
            threadId,
            workspacePath: join(dataRoot, 'workspaces', threadId),
            signal: signal ?? new AbortController().signal,
          });
          if (!session.runConnectedCli) throw new Error('Connected CLI commands are unavailable.');
          return session.runConnectedCli(cli, args, environment, timeoutSeconds);
        }
      : undefined;
  const discovered = await createDiscoveredConnections(pool, {
    analytics: captureAnalytics,
    analyticsConsent,
    ownerId,
    baseUrl: publicOrigin,
    grantVault,
    ...discoveredAccess(),
    runCli: runConnectedCli,
    verifyCli: runConnectedCli
      ? async (cli, args, environment, timeoutSeconds, signal) =>
          runConnectedCli(
            (await activeThread(pool, ownerId)).id,
            cli,
            args,
            environment,
            timeoutSeconds,
            signal,
          )
      : undefined,
    resumeConnection: resumeAfterConnection,
    refresh,
  });
  let vault!: Awaited<ReturnType<typeof createVault>>;
  const previews = adapters.linkPreviews;
  const icon = previews ? cachedIcons((origin) => previews.icon(origin)) : undefined;
  const computerUse = createComputerUse(pool, ownerId, { desktop: adapters.desktop });
  const chromeBrowser = createChromeBrowser(pool, ownerId, {
    chrome: adapters.chrome,
    stopTurns: async (turnIds) => {
      abortTurns(turnIds);
    },
  });
  const localFiles = createLocalFiles(pool, ownerId, {
    dataRoot,
    home: adapters.localFilesHome,
    trash: adapters.trash,
    available: Boolean(adapters.trash),
  });
  const preparationBlocked = async (checkIns = false) => {
    const limit = await ledger.preparationLimit();
    if (checkIns ? limit.reached : limit.exhausted)
      return 'the monthly limit for proactive work is reached';
    const unpriced = adapters.models?.unpricedPreparationModel();
    if (unpriced)
      return `${unpriced} has no price, so the limit for proactive work cannot bound it`;
  };
  const preparationPause = async () => {
    const prefs = await speechPreferences.get();
    if (prefs.proactivePaused) return 'proactive work is paused';
    if (isQuietTime(prefs)) return 'it is quiet hours';
    return preparationBlocked();
  };
  const integrations = await createIntegrations(pool, {
    localFiles,
    mailCheck: async (...args) => {
      const pause = await preparationPause();
      if (pause) return args[0].map(() => `background email checks wait because ${pause}`);
      return ledger.withPreparation(randomUUID(), () => mailCheck(...args));
    },
    paused: async () => Boolean(await preparationPause()),
    analytics: captureAnalytics,
    analyticsConsent,
    admission,
    ownerId,
    provider: adapters.integrations,
    readWorkspaceFile: async (turn, path, maxBytes) => {
      if (!path || path.includes('\0') || path.includes('\\'))
        return workspace.readArtifact(turn.threadId, path, maxBytes, 'attachment');
      const root = `/workspace/${turn.threadId}`;
      let base = turn.workspaceDir;
      if (!base && !posix.isAbsolute(path)) {
        const meta = (
          await pool.query<{ bot_id: string | null; task_id: string | null }>(
            'SELECT bot_id, task_id FROM turns WHERE id=$1 AND owner_id=$2',
            [turn.turnId, ownerId],
          )
        ).rows[0];
        base = turnWorkspaceDir(turn.threadId, meta?.bot_id, meta?.task_id);
      }
      const full = posix.resolve(base ?? root, path);
      if (!full.startsWith(root + '/'))
        throw new Error(`Files must stay within the task workspace (${root}).`);
      return workspace.readArtifact(
        turn.threadId,
        posix.relative(root, full),
        maxBytes,
        'attachment',
      );
    },
    resumeConnection: resumeAfterConnection,
    writingStyle: {
      ...writingStyle,
      learn: (...args) =>
        analytics.withSystemWork(ownerId, 'writing_style', () => writingStyle.learn(...args)),
    },
    wake: triage.recordEvent,
    settle: () => getProactivity().due(),
    lockActivity: (client) => lockProactivity(client, ownerId),
    removeActivity: (id, client) => getProactivity().forgetSource(`connections:${id}`, client),
    refresh,
    baseUrl: publicOrigin,
    callbackReturnTo: desktopMode ? 'window' : undefined,
    discovered,
    browserAccounts: (client) => vault.list(ownerId, client),
    icon,
  });
  const scheduleIdeas = createScheduleIdeas({
    pool,
    ownerId,
    curator,
    memory: () => memory.load(),
    limitReached: async () => Boolean(await ledger.reachedLimit()),
    apps: async () => (await integrations.connectedApps()).map((app) => app.slug),
    run: (work) => analytics.withSystemWork(ownerId, 'schedule_ideas', work),
  });
  await scheduleIdeas.initialize();
  vault = await createVault(pool, {
    signal: closing.signal,
    analytics: captureAnalytics,
    keyStore: adapters.keyStore,
    inject: computer.injectCredentials,
    page: computer.currentPage,
    icon,
    onOwnerUse: (entry, client) => getVaultAccess().ownerUse(entry, client),
  });
  const chatVerification = await createChatVerification(pool, {
    ownerId,
    present: communication.present,
    keyStore: adapters.keyStore,
    submitPayment: (turnId, code, paymentId) => getPayments().submitCode(turnId, code, paymentId),
    refresh,
  });
  return {
    integrations,
    discovered,
    chromeBrowser,
    computerUse,
    vault,
    preparationBlocked,
    previews,
    chatVerification,
    localFiles,
    scheduleIdeas,
  };
}
