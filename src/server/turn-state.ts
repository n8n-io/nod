import { cancelTurnOperations } from './turn-cancellation.ts';
import { PgBoss } from 'pg-boss';
import type { PoolClient } from 'pg';
import { pool, poolSize } from './db.ts';
import { afterCommit, transaction } from './transaction.ts';
import { databaseUrl, ownerId } from './config.ts';
import { lockThread } from './turn-records.ts';
import { turnStopped } from './turn-context.ts';

export const queue = 'thread-drain';

export const turnLeaseMs = 60_000;

export const boss = new PgBoss({
  connectionString: databaseUrl,
  schema: process.env.PGBOSS_SCHEMA || 'pgboss',
  max: Math.min(4, Math.max(2, poolSize(process.env.DATABASE_POOL_MAX, 6))),
});

export const running = new Map<string, AbortController>();

export const runningFences = new Map<string, { fenceToken: number; markLeaseLost: () => void }>();

export const streamedTurns = new Set<string>();

export function turnStreamedReply(turnId: string): boolean {
  return streamedTurns.has(turnId);
}

export function runningTurnFence(turnId: string): number | undefined {
  return runningFences.get(turnId)?.fenceToken;
}

export const inflight = new Set<Promise<void>>();

let stopping = false;

let nextStop = new AbortController();

let chatStop = new AbortController();

export const intakeSignals = new WeakMap<AbortSignal, { stop: AbortSignal; chat: AbortSignal }>();

export const stopSignal = () => {
  const signals = { stop: nextStop.signal, chat: chatStop.signal };
  const arrival = AbortSignal.any([signals.stop]);
  intakeSignals.set(arrival, signals);
  return arrival;
};

export const delayedDrains = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleDelayedWake(threadId: string, startAfter: Date) {
  const delay = Math.max(0, startAfter.getTime() - Date.now()) + 15;
  if (delay > 10_000) return;
  const previous = delayedDrains.get(threadId);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    if (delayedDrains.get(threadId) === timer) delayedDrains.delete(threadId);
    if (drainWorker && !stopping) boss.notifyWorker(drainWorker);
  }, delay);
  timer.unref();
  delayedDrains.set(threadId, timer);
}

export async function withTurnLock<T>(
  turn: string | { turnId: string; signal: AbortSignal; fenceToken?: number },
  operation: (client: PoolClient) => Promise<T>,
  database?: PoolClient,
) {
  const turnId = typeof turn === 'string' ? turn : turn.turnId;
  const signal = typeof turn === 'string' ? running.get(turn)?.signal : turn.signal;
  const expectedFence = typeof turn === 'string' ? undefined : turn.fenceToken;
  const execute = async (client: PoolClient) => {
    signal?.throwIfAborted();
    const { rows } = await client.query<{ status: string; fence_token: number; expired: boolean }>(
      `SELECT u.status,u.fence_token,(u.lease_expires_at IS NOT NULL AND u.lease_expires_at<=now()) AS expired
       FROM turns u JOIN threads th ON th.id=u.thread_id
       WHERE u.id=$1 AND u.owner_id=$2 AND th.archived_at IS NULL FOR NO KEY UPDATE OF u`,
      [turnId, ownerId],
    );
    signal?.throwIfAborted();
    if (rows[0]?.status !== 'running') throw turnStopped();
    if (expectedFence !== undefined && rows[0].fence_token !== expectedFence) throw turnStopped();
    if (rows[0].expired) {
      if (expectedFence !== undefined && !stopping && running.get(turnId)?.signal === signal) {
        await client.query(
          `UPDATE turns SET lease_expires_at=now()+($3::bigint * interval '1 millisecond')
           WHERE id=$1 AND owner_id=$2 AND status='running' AND fence_token=$4`,
          [turnId, ownerId, turnLeaseMs, expectedFence],
        );
      } else {
        throw turnStopped();
      }
    }
    return operation(client);
  };
  return database ? execute(database) : transaction(execute, pool, signal);
}

let drainWorker: string | undefined;

export async function wakeThreadAt(client: PoolClient, at: Date) {
  await sendDrain(client, (await lockThread(client)).id, at);
}

export async function sendDrain(
  client: PoolClient | undefined,
  threadId: string,
  startAfter?: Date,
) {
  if (!client && stopping) return;
  await boss.send(
    queue,
    { threadId },
    {
      ...(client
        ? { db: { executeSql: (sql: string, values: unknown[]) => client.query(sql, values) } }
        : {}),
      ...(startAfter ? { startAfter } : {}),
      retryLimit: 2,
    },
  );
  if (!startAfter) afterCommit(client ?? {}, () => drainWorker && boss.notifyWorker(drainWorker));
  else afterCommit(client ?? {}, () => scheduleDelayedWake(threadId, startAfter));
}

export function abortTurns(ids: string[]) {
  cancelTurnOperations(ids);
  for (const id of ids) running.get(id)?.abort();
}

export const turnState = {
  get stopping() {
    return stopping;
  },
  set stopping(value: boolean) {
    stopping = value;
  },
  get nextStop() {
    return nextStop;
  },
  set nextStop(value: AbortController) {
    nextStop = value;
  },
  get chatStop() {
    return chatStop;
  },
  set chatStop(value: AbortController) {
    chatStop = value;
  },
  get drainWorker() {
    return drainWorker;
  },
  set drainWorker(value: string | undefined) {
    drainWorker = value;
  },
};
