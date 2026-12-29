import type { PoolClient } from 'pg';
import type { RuntimeContext } from '../ports/agent.ts';
import { analyticsModel, turnEvents } from './analytics.ts';
import { localArtifacts } from './artifacts.ts';
import { ownerId } from './config.ts';
import { cancellationTransaction, pool } from './db.ts';
import { refresh } from './events.ts';
import { logFailure } from './failure-log.ts';
import {
  analyticsWork,
  type ThreadDependencies,
  type TurnSource,
  turnStopped,
} from './turn-context.ts';
import type { TurnRef } from './turn-records.ts';
import type { TurnRun } from './turn-run.ts';
import { running, runningFences, streamedTurns, turnState, withTurnLock } from './turn-state.ts';

export async function setUpTurn(turn: TurnRun['turn'], dependencies: ThreadDependencies) {
  const startedAt = Date.now();
  const providerChannel = String(turn.channel).split(':')[0];
  let routed: Awaited<ReturnType<NonNullable<ThreadDependencies['workModel']>>>;
  let routeError: unknown;
  try {
    routed = await dependencies.workModel?.(turn.id);
  } catch (error) {
    routeError = error;
  }
  const selectedModel = routed
    ? { provider: routed.provider, name: routed.name, configured: true }
    : dependencies.currentModel?.();
  const model = selectedModel?.configured
    ? analyticsModel(selectedModel.provider, selectedModel.name)
    : undefined;
  const work = dependencies.analytics
    ? await analyticsWork(turn).catch(() => undefined)
    : undefined;
  const scheduleDefault =
    work?.work_type === 'scheduled'
      ? await dependencies.scheduleDefault?.(turn.id as string).catch(() => undefined)
      : undefined;
  const analyticsProperties = {
    ...work,
    ...(dependencies.taskClassification ? { task_taxonomy_version: 1 as const } : {}),
    source: turn.source as TurnSource,
    channel: (['web', 'telegram', 'whatsapp'].includes(providerChannel)
      ? providerChannel
      : 'other') as 'web' | 'telegram' | 'whatsapp' | 'other',
    background: Boolean(turn.background),
    chat: (turn.bot_id ? 'bot' : 'nod') as 'nod' | 'bot',
    ...model,
  };
  if (work)
    dependencies.analytics?.({
      event: 'turn_started',
      properties: { ...analyticsProperties, ...work },
    });
  return {
    startedAt,
    providerChannel,
    routed,
    routeError,
    selectedModel,
    work,
    scheduleDefault,
    analyticsProperties,
  };
}

export type TurnSetup = Awaited<ReturnType<typeof setUpTurn>>;

export function createTurnRun(turn: TurnRun['turn'], dependencies: ThreadDependencies) {
  const turnId = turn.id as string;
  const fenceToken = typeof turn.fence_token === 'number' ? turn.fence_token : undefined;
  const threadId = turn.thread_id as string;
  const ref: TurnRef = { threadId, turnId, browserId: turn.session_id, chat: turn.bot_id ?? null };
  const artifacts = dependencies.artifacts ?? localArtifacts;
  const controller = new AbortController();
  const { signal } = controller;
  running.set(turnId, controller);
  if (turnState.stopping) controller.abort();
  const current = async <T>(operation: (client: PoolClient) => Promise<T>) => {
    if (signal.aborted) throw turnStopped();
    return withTurnLock({ turnId, signal, fenceToken }, operation);
  };
  const ensureCurrent = () => current(async () => {});
  const run: TurnRun = {
    ownerMessageIds: [],
    burst: [],
    turn,
    dependencies,
    ref,
    turnId,
    threadId,
    fenceToken,
    artifacts,
    controller,
    signal,
    current,
    ensureCurrent,
    replies: [],
    plainReplies: [],
    published: new Map(),
    filed: [],
    shared: [],
    settledTurn: false,
    leaseLost: false,
    timeoutKind: undefined,
    replyCommitted: false,
    sourceMessageId: null,
    taskStarted: false,
    assignmentResult: undefined,
    explicitAudio: false,
    voice: false,
    ownerMessage: false,
    outcome: 'failed',
    waitingReason: undefined,
    limited: false,
    failure: 'unknown',
    modelFailure: { kind: 'unknown' },
    modelOutput: false,
  };
  return run;
}

export async function scheduledTurn(run: TurnRun, work: TurnSetup['work']) {
  const { turn, dependencies, threadId, turnId } = run;
  let scheduleCache: RuntimeContext['scheduleCache'];
  if (turn.source === 'schedule')
    try {
      scheduleCache = await dependencies.scheduleCache?.(turnId);
    } catch (error) {
      logFailure('schedule_cache_policy_failed', error, { threadId, turnId });
    }
  const scheduledRun =
    turn.source === 'schedule' ||
    (Boolean(turn.background) &&
      (work
        ? work.work_type === 'scheduled'
        : turn.session_id !== threadId &&
          Boolean(
            (
              await pool.query(
                "SELECT 1 FROM turns WHERE id=$1 AND owner_id=$2 AND source='schedule'",
                [turn.session_id, ownerId],
              )
            ).rowCount,
          )));
  return { scheduleCache, scheduledRun };
}

export async function endTurnRun(run: TurnRun, setup: TurnSetup, watch: { stop: () => void }) {
  const { turn, dependencies, signal, turnId } = run;
  const { startedAt, work, scheduleDefault, analyticsProperties } = setup;
  run.settledTurn = true;
  watch.stop();
  if (signal.aborted && !turnState.stopping && !run.timeoutKind && !run.leaseLost)
    await cancellationTransaction((client) =>
      client.query(
        "UPDATE turns SET status='cancelled',lease_expires_at=NULL,fence_token=fence_token+1,finished_at=now() WHERE id=$1 AND owner_id=$2 AND status='running'",
        [turnId, ownerId],
      ),
    )
      .then(({ rowCount }) => {
        if (rowCount) refresh();
      })
      .catch((error: unknown) => logFailure('turn_cancellation_failed', error));
  if (work)
    for (const event of turnEvents({
      ...analyticsProperties,
      ...work,
      outcome: run.outcome,
      result:
        run.outcome === 'succeeded'
          ? run.replyCommitted
            ? 'reply'
            : run.taskStarted
              ? 'task_started'
              : 'no_reply'
          : run.outcome === 'waiting_user' || run.outcome === 'waiting_credentials'
            ? 'needs_owner'
            : run.outcome,
      duration_ms: Math.max(0, Date.now() - startedAt),
      queue_duration_ms: Math.max(0, startedAt - new Date(turn.created_at).getTime()),
      ...(scheduleDefault ? { schedule_default: scheduleDefault } : {}),
      ...(run.waitingReason ? { waiting_reason: run.waitingReason } : {}),
      ...(run.outcome === 'failed'
        ? {
            failure_reason: run.limited
              ? ('spending_limit' as const)
              : run.modelOutput
                ? ('model' as const)
                : run.failure,
            ...(run.failure === 'model' || run.modelOutput
              ? {
                  failure_class: run.modelFailure.kind,
                  ...(run.modelFailure.status ? { provider_status: run.modelFailure.status } : {}),
                }
              : {}),
          }
        : {}),
    }))
      dependencies.analytics?.(event);
  running.delete(turnId);
  runningFences.delete(turnId);
  streamedTurns.delete(turnId);
  dependencies.endTurn?.(turnId);
}
