import { logFailure } from './failure-log.ts';
import { pool } from './db.ts';
import { transaction } from './transaction.ts';
import { turnChainSql } from './turn-chain.ts';
import { ownerId } from './config.ts';
import { refresh } from './events.ts';
import {
  ContextLimitError,
  ModelRequestError,
  modelOutputFailure,
  OutputLimitError,
  ToolFailureError,
} from '../ports/agent.ts';
import { spendingLimitReached } from './ledger.ts';
import {
  errorType,
  failAtLimit,
  failTurn,
  failureText,
  hostFailure,
  insertEvent,
  interrupted,
  interruption,
  lockThread,
  offlineFailure,
  offlineHint,
} from './turn-records.ts';
import { sendDrain, turnState } from './turn-state.ts';
import type { createTurnPost } from './turn-post.ts';
import type { TurnRun } from './turn-run.ts';
import type { startTurnWatch } from './turn-watch.ts';

const maxReadOnlyRetries = 1;
const readOnlyRetryDelayMs = 2_000;

type TurnFailureTools = Pick<ReturnType<typeof createTurnPost>, 'post'> &
  Pick<ReturnType<typeof startTurnWatch>, 'timeoutFailure'> & {
    selectedModel: { provider?: Parameters<typeof offlineFailure>[1] } | undefined;
  };

export async function settleTurnFailure(run: TurnRun, error: unknown, tools: TurnFailureTools) {
  const { turn, dependencies, turnId, threadId, fenceToken, signal, shared } = run;
  const { post, timeoutFailure, selectedModel } = tools;
  if (turnState.stopping) {
    run.outcome = 'interrupted';
    return;
  }
  if (shared.length) await post('', shared.splice(0)).catch(() => {});
  if (signal.aborted) {
    if (run.timeoutKind) {
      run.outcome = 'failed';
      const limit = timeoutFailure();
      await failTurn(turnId, dependencies.present, limit.message, {
        expected: true,
        failure: 'unknown',
        cause: limit.cause,
      });
      return;
    }
    if (run.leaseLost) {
      run.outcome = 'interrupted';
      await failTurn(turnId, dependencies.present, interrupted, {
        cause: interruption(true, dependencies.desktopRuntime),
      });
      return;
    }
    run.outcome = 'cancelled';
    return;
  }
  if (error instanceof Error && error.message === spendingLimitReached) {
    run.limited = true;
    const limit = await dependencies.spendingLimit?.().catch(() => null);
    await failAtLimit(turnId, limit?.monthlyUsd);
  } else if (
    error instanceof Error &&
    'code' in error &&
    error.code === 'owner_instruction_unavailable' &&
    'notRun' in error &&
    error.notRun === true
  ) {
    const reason = failureText(error);
    await failTurn(turnId, undefined, reason, {
      expected: true,
      cause: { reason, code: error.code },
    });
  } else if (error instanceof ModelRequestError && error.failure?.kind === 'preparation_limit') {
    run.failure = 'preparation_limit';
    run.settledTurn = true;
    const text = failureText(error);
    await failTurn(turnId, dependencies.present, text, {
      failure: run.failure,
      expected: true,
      cause: { reason: text, link: 'usage' },
    });
  } else {
    const offline = offlineFailure(error, selectedModel?.provider);
    run.failure = offline ? 'offline' : error instanceof ModelRequestError ? 'model' : 'unknown';
    if (error instanceof ModelRequestError) {
      const status = Number(error.failure?.status);
      const kind = error.failure?.kind;
      run.modelFailure = {
        kind:
          error instanceof ContextLimitError
            ? 'context_too_large'
            : kind === undefined || kind === 'preparation_limit'
              ? 'unknown'
              : kind,
        ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
      };
    }
    const output = modelOutputFailure(error);
    if (output) {
      run.modelOutput = true;
      run.modelFailure = { kind: output };
    }
    const host = run.failure === 'unknown' ? hostFailure(error) : undefined;
    const text = offline
      ? `${offline.reason} (${offline.code}).`
      : (host?.text ?? failureText(error));
    const alternative =
      run.failure === 'model' || output ? dependencies.modelAlternative?.() : undefined;
    const server = Boolean(offline && dependencies.desktopRuntime);
    logFailure('turn_failed', error, {
      threadId,
      turnId,
      sessionId: turn.session_id,
      databasePool: {
        max: pool.options.max,
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
      },
    });
    const retryableReadOnly =
      (run.failure === 'offline' ||
        (run.failure === 'model' &&
          ['rate_limited', 'timeout', 'unavailable'].includes(run.modelFailure.kind))) &&
      !run.replyCommitted &&
      !run.taskStarted &&
      run.ownerMessageIds.length <= 1 &&
      !(error instanceof ContextLimitError) &&
      !(error instanceof OutputLimitError) &&
      !run.modelOutput &&
      Number(turn.retry_count ?? 0) < maxReadOnlyRetries;
    if (
      retryableReadOnly &&
      !(
        turn.source_id &&
        (await Promise.resolve()
          .then(() => dependencies.skipTurn?.(turn.source_id!))
          .catch(() => true))
      )
    ) {
      const requeued = await transaction(async (client) => {
        if ((await lockThread(client)).id !== threadId) return false;
        const safe = await client.query<{ id: string }>(
          `${turnChainSql()}
             SELECT u.id FROM turns u
             WHERE u.id=$1 AND u.owner_id=$2 AND u.status='running'
               AND ($4::integer IS NULL OR u.fence_token=$4)
               AND u.outside_action_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM turns x JOIN chain c ON c.id=x.id WHERE x.outside_action_at IS NOT NULL)
               AND NOT EXISTS (SELECT 1 FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
                 WHERE a.owner_id=u.owner_id AND a.status IN ('confirmed','executing','uncertain','completed'))
               AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.owner_id=u.owner_id AND t.turn_id=u.id)
             FOR UPDATE`,
          [turnId, ownerId, threadId, fenceToken ?? null],
        );
        if (!safe.rowCount) return false;
        const retryAt = new Date(Date.now() + readOnlyRetryDelayMs);
        await client.query(
          `UPDATE turns SET status='queued',retry_count=retry_count+1,started_at=NULL,
             lease_expires_at=NULL,fence_token=fence_token+1,start_after=$3
             WHERE id=$1 AND owner_id=$2`,
          [turnId, ownerId, retryAt],
        );
        await insertEvent(client, turnId, 'retry', `Retrying after transient failure: ${text}`);
        await sendDrain(client, threadId, retryAt);
        return true;
      }, pool).catch(() => false);
      if (requeued) {
        run.settledTurn = true;
        run.outcome = 'retried';
        refresh();
        return;
      }
    }
    run.settledTurn = true;
    await failTurn(turnId, dependencies.present, text, {
      failure: run.failure,
      expected:
        error instanceof ToolFailureError || error instanceof OutputLimitError || host?.expected,
      type: errorType(error),
      next: alternative ?? (server ? offlineHint : undefined),
      contextExhausted: error instanceof ContextLimitError,
      cause: offline
        ? { ...offline, ...(server ? { link: 'server' as const } : {}) }
        : run.failure === 'model'
          ? { reason: [text, alternative].filter(Boolean).join(' '), link: 'models' }
          : undefined,
    });
  }
}
