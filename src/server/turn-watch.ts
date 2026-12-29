import { ownerId } from './config.ts';
import { pool } from './db.ts';
import { inactivityLimitCause, runtimeLimitCause } from './turn-records.ts';
import type { TurnRun } from './turn-run.ts';
import { abortTurns, running, runningFences, turnLeaseMs, turnState } from './turn-state.ts';

const turnHeartbeatMs = 20_000;
const turnInactivityMs = 30 * 60_000;
const turnMaxWallClockMs = 4 * 60 * 60_000;

export function startTurnWatch(run: TurnRun) {
  const { turnId, fenceToken, signal, controller, dependencies } = run;
  if (fenceToken !== undefined)
    runningFences.set(turnId, {
      fenceToken,
      markLeaseLost: () => {
        run.leaseLost = true;
      },
    });
  const renewLease = () => {
    if (run.settledTurn || signal.aborted || turnState.stopping) return;
    void pool
      .query(
        `UPDATE turns SET lease_expires_at=now()+($3::bigint * interval '1 millisecond')
         WHERE id=$1 AND owner_id=$2 AND status='running'
           AND (($4::integer IS NOT NULL AND fence_token=$4)
             OR ($4::integer IS NULL AND (lease_expires_at IS NULL OR lease_expires_at>now())))`,
        [turnId, ownerId, turnLeaseMs, fenceToken ?? null],
      )
      .then(({ rowCount }) => {
        if (
          !rowCount &&
          !run.settledTurn &&
          !signal.aborted &&
          !turnState.stopping &&
          running.get(turnId) === controller
        ) {
          run.leaseLost = true;
          abortTurns([turnId]);
        }
      })
      .catch(() => {});
  };
  const leaseTimer = setInterval(renewLease, turnHeartbeatMs);
  leaseTimer.unref();
  const inactivityTimeoutMs = dependencies.turnInactivityMs ?? turnInactivityMs;
  const maxWallClockMs = dependencies.turnMaxWallClockMs ?? turnMaxWallClockMs;
  let lastProgressAt = performance.now();
  let activeBoundedCalls = 0;
  let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
  const touchProgress = () => {
    lastProgressAt = performance.now();
  };
  const scheduleInactivityCheck = () => {
    clearTimeout(inactivityTimer);
    inactivityTimer = undefined;
    if (run.settledTurn || signal.aborted || turnState.stopping || activeBoundedCalls > 0) return;
    const remaining = inactivityTimeoutMs - (performance.now() - lastProgressAt);
    if (remaining <= 0) {
      run.timeoutKind ??= 'inactivity';
      abortTurns([turnId]);
      return;
    }
    inactivityTimer = setTimeout(scheduleInactivityCheck, remaining);
    inactivityTimer.unref();
  };
  const holdProgress = async <T>(work: () => Promise<T>) => {
    activeBoundedCalls++;
    clearTimeout(inactivityTimer);
    inactivityTimer = undefined;
    try {
      return await work();
    } finally {
      activeBoundedCalls = Math.max(0, activeBoundedCalls - 1);
      touchProgress();
      scheduleInactivityCheck();
    }
  };
  const timeoutFailure = () =>
    run.timeoutKind === 'ceiling'
      ? {
          message: 'This turn reached its 4-hour runtime limit and was stopped.',
          cause: runtimeLimitCause,
        }
      : {
          message: 'This turn made no progress for 30 minutes and was stopped.',
          cause: inactivityLimitCause,
        };
  scheduleInactivityCheck();
  const wallClockTimer = setTimeout(() => {
    run.timeoutKind ??= 'ceiling';
    abortTurns([turnId]);
  }, maxWallClockMs);
  wallClockTimer.unref();
  return {
    touchProgress,
    holdProgress,
    timeoutFailure,
    stop: () => {
      clearInterval(leaseTimer);
      clearTimeout(inactivityTimer);
      clearTimeout(wallClockTimer);
    },
  };
}
