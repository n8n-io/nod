import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  canReuseWorkCost,
  modelSource,
  repriceUsd,
  sumWorkUsage,
  type ModelSelection,
} from '../shared/models.ts';
import { createActivity } from './activity.ts';
import type { ApplicationServices } from './application-services.ts';
import { createBotThemes } from './bot-themes.ts';
import { createBots } from './bots.ts';
import { dataRoot, ownerId } from './config.ts';
import { pool } from './db.ts';
import { refresh } from './events.ts';
import { createPersonalService } from './personal.ts';
import type { createProcedureCurator } from './procedure-curator.ts';
import { createTasks } from './tasks.ts';
import { boss, enqueueTurn } from './thread.ts';
import { getPreferences } from './triage.ts';

type WorkWiringServices = Pick<
  ApplicationServices,
  | 'options'
  | 'adapters'
  | 'captureAnalytics'
  | 'analytics'
  | 'phoneOffer'
  | 'memory'
  | 'learnedSkills'
  | 'addedSkills'
  | 'consumers'
  | 'ledger'
  | 'admission'
  | 'workspace'
  | 'getChannels'
> & {
  curator: ReturnType<ApplicationServices['ledger']['curator']>;
  procedureCurator: ReturnType<typeof createProcedureCurator>;
  closing: AbortController;
  getIntegrations(): ApplicationServices['integrations'];
  retireScheduleConfirmations: PersonalDependencies['retireScheduleConfirmations'];
  safeRemoteFetch(input: string, init?: RequestInit): Promise<Response>;
};
type PersonalDependencies = Parameters<typeof createPersonalService>[0];
type WakeCheck = NonNullable<Parameters<typeof createTasks>[0]['evaluateWakeCheck']>;

function createWakeCheck(safeRemoteFetch: WorkWiringServices['safeRemoteFetch']): WakeCheck {
  return async (threadId, taskId, check) => {
    if (check.kind === 'file_exists') {
      const taskRoot = resolve(dataRoot, 'workspaces', threadId, 'tasks', taskId);
      const full = resolve(taskRoot, check.target);
      if (!full.startsWith(`${taskRoot}/`) && full !== taskRoot) return { changed: false };
      const realTaskRoot = await realpath(taskRoot).catch(() => taskRoot);
      const info = await lstat(full).catch(() => null);
      if (!info || info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
        return check.baseline === 'absent'
          ? { changed: false, baseline: 'absent' }
          : { changed: false, baseline: 'absent' };
      }
      const realFull = await realpath(full).catch(() => null);
      if (!realFull || (!realFull.startsWith(`${realTaskRoot}/`) && realFull !== realTaskRoot))
        return { changed: false };
      if (check.baseline === 'present') return { changed: false, baseline: 'present' };
      return {
        changed: true,
        baseline: 'present',
        summary: `Workspace path ${check.target} is now present.`,
      };
    }
    const response = await safeRemoteFetch(check.target, {
      method: 'GET',
      headers: { accept: 'text/plain, text/html, application/json;q=0.9, */*;q=0.5' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const fingerprint = `http:${response.status}`;
      if (!check.baseline || check.baseline === fingerprint)
        return { changed: false, baseline: fingerprint };
      return {
        changed: true,
        baseline: fingerprint,
        summary: `URL returned HTTP ${response.status}.`,
      };
    }
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const limit = 65_536;
    if (reader) {
      try {
        while (total < limit) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value?.byteLength) {
            const take = Math.min(value.byteLength, limit - total);
            chunks.push(take === value.byteLength ? value : value.subarray(0, take));
            total += take;
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    }
    const hash = createHash('sha256');
    for (const chunk of chunks) hash.update(chunk);
    const fingerprint = hash.digest('hex');
    if (!check.baseline) return { changed: false, baseline: fingerprint };
    if (fingerprint === check.baseline) return { changed: false, baseline: fingerprint };
    return {
      changed: true,
      baseline: fingerprint,
      summary: `Content at ${check.target} changed.`,
    };
  };
}

function createDescribeModelChoice(
  adapters: WorkWiringServices['adapters'],
  tasks: ApplicationServices['tasks'],
  personal: ApplicationServices['personal'],
) {
  return async function describeModelChoice(input: Record<string, unknown>) {
    const models = adapters.models;
    if (!models) return undefined;
    const view = models.view();
    const scope = String(input.scope ?? 'chat');
    const id = typeof input.id === 'string' ? input.id : undefined;
    const choice =
      input.use === 'light'
        ? (view.light ?? view.selection)
        : input.use === 'same'
          ? scope === 'schedule' || scope === 'task'
            ? models.workModel(
                scope === 'task' && id
                  ? ((await tasks.workOf(id)) ?? { kind: 'chat' })
                  : { kind: 'schedule' },
              ).selection
            : view.selection
          : { connectionId: String(input.connectionId), modelId: String(input.modelId) };
    const connection = view.connections.find((item) => item.id === choice?.connectionId);
    const model = connection?.models.find((item) => item.id === choice?.modelId);
    if (!connection || !model) return undefined;
    const work =
      scope === 'schedule'
        ? id
          ? `the schedule "${(await personal.getSchedule(id)).title}"`
          : 'the schedule being created'
        : scope === 'task'
          ? id
            ? `the task "${await tasks.modelTask(id)}"`
            : 'the task being started'
          : {
              chat: 'when the owner talks to Nod',
              schedules: 'schedules without their own model and work Nod starts on its own',
            }[scope];
    return {
      service: modelSource(connection),
      account: connection.label,
      model: model.name,
      for: work,
      ...(input.use === 'light' ? { choice: 'the light model' } : {}),
      ...(input.use === 'same' ? { choice: 'back to the default' } : {}),
    };
  };
}

export async function createWorkServices(services: WorkWiringServices) {
  const {
    options,
    adapters,
    captureAnalytics,
    analytics,
    phoneOffer,
    memory,
    learnedSkills,
    addedSkills,
    consumers,
    ledger,
    admission,
    workspace,
    getChannels,
    curator,
    procedureCurator,
    closing,
    getIntegrations,
    retireScheduleConfirmations,
    safeRemoteFetch,
  } = services;
  const personal = createPersonalService({
    analytics: captureAnalytics,
    pool,
    ownerId,
    scheduler: boss,
    enqueueTurn,
    refresh,
    ownerChannel: (client) => getChannels()?.ownerChannel(client) ?? Promise.resolve('web'),
    channelPaired: () => getChannels()?.paired() ?? false,
    firstBrief: {
      connected: async () =>
        (await getIntegrations().connectedApps()).some(({ connectionId }) => Boolean(connectionId)),
      modelReady: () => adapters.model.configured,
      timeZone: async () => (await getPreferences()).timeZone,
    },
    phoneOffer,
    retireScheduleConfirmations,
    memory,
    learnedSkills,
    addedSkills,
    models: adapters.models,
    localFilesAvailable: Boolean(adapters.trash),
    consumers,
    stopConsumer: (id) => boss.offWork('scheduled-task', { id, wait: true }),
    clearBrowser: (id) => adapters.computer.clear(id),
    taskModels: {
      list: () => tasks.ownModels(),
      title: (id, client) => tasks.modelTask(id, client),
      set: (client, id, model) => tasks.setModel(client ?? pool, id, model, 'agent'),
    },
    modelProjection: async (scope, id, model, client) => {
      const models = adapters.models;
      if (!models) return null;
      const usage = await ledger.workUsage(client);
      const spent =
        scope === 'schedule'
          ? usage.schedules[id!]
          : scope === 'task'
            ? usage.tasks[id!]
            : scope === 'schedules'
              ? sumWorkUsage(usage.lanes.schedule, usage.lanes.background)
              : usage.lanes.chat;
      const last30Usd = spent ? spent.agentUsd + spent.otherUsd : 0;
      if (!spent || last30Usd <= 0) return null;
      const origin =
        scope === 'schedule'
          ? { kind: 'schedule' as const }
          : scope === 'task'
            ? ((await tasks.workOf(id!, client)) ?? { kind: 'chat' as const })
            : { kind: 'chat' as const };
      const target = models.priceOf(
        model === 'light'
          ? (models.light() ?? models.view().selection)
          : (model ?? models.workModel(origin).selection),
      );
      if (!target) return null;
      const withChoiceUsd = canReuseWorkCost(spent, target.modelId, target.pricing)
        ? last30Usd
        : repriceUsd(spent, target.pricing, target.audio);
      return { last30Usd, withChoiceUsd };
    },
    sessionCosts: ledger.sessionCosts,
    sessionUsage: ledger.sessionUsage,
    recentTurnUsage: ledger.recentTurnUsage,
    ...(adapters.models
      ? {
          validateModel: (choice: ModelSelection) => adapters.models!.validateChoice(choice),
          workPricing: (own: ModelSelection | null) => adapters.models!.pricing('schedule', own),
          modelPaused: (model: ModelSelection | null) =>
            adapters.models!.paused({ kind: 'schedule', schedule: model }),
        }
      : {}),
    watchable: (connectionIds, client) => getIntegrations().watchable(connectionIds, client),
    watchState: async (connectionIds) => getIntegrations().watchState(connectionIds),
  });
  await personal.initialize({ workers: false });
  const tasks = createTasks({
    pool,
    ownerId,
    analytics: captureAnalytics,
    refresh,
    clearBrowser: (id) => adapters.computer.clear(id),
    evaluateWakeCheck: createWakeCheck(safeRemoteFetch),
    onTaskDone: (taskId) => {
      if (options.workers !== false) void procedureCurator.enqueue(taskId);
    },
    ...(adapters.models
      ? { validateModel: (choice: ModelSelection) => adapters.models!.validateChoice(choice) }
      : {}),
  });
  await tasks.initialize();
  const botThemes = createBotThemes({
    pool,
    ownerId,
    curator,
    memory: () => memory.load(),
    limitReached: async () => Boolean(await ledger.reachedLimit()),
    allowed: () =>
      adapters.models
        ? adapters.models.automaticRequestsAllowed({ kind: 'background' }, true)
        : Promise.resolve(true),
    signal: closing.signal,
    run: (work) => analytics.withSystemWork(ownerId, 'bot_themes', work),
  });
  const bots = createBots({
    pool,
    ownerId,
    analytics: captureAnalytics,
    offerThemes: (id) => {
      void admission.run(() => botThemes.offer(id));
    },
    nodModel: () => adapters.models?.view().selection ?? null,
    clearBrowser: (id) => adapters.computer.clear(id),
    removeSchedule: (id) => personal.removeSchedule(id),
    retireWorkspace: async (bot) => {
      const thread = await pool.query<{ id: string }>(
        'SELECT id FROM threads WHERE owner_id=$1 AND archived_at IS NULL',
        [ownerId],
      );
      if (thread.rows[0]) await workspace.retireBot?.(thread.rows[0].id, bot);
    },
    ...(adapters.models
      ? { validateModel: (choice: ModelSelection) => adapters.models!.validateChoice(choice) }
      : {}),
  });
  const describeModelChoice = createDescribeModelChoice(adapters, tasks, personal);
  const activity = createActivity({
    pool,
    ownerId,
    model: () => adapters.models?.current.label,
    keepAwake: adapters.keepAwake,
  });
  return { personal, tasks, bots, describeModelChoice, activity };
}
