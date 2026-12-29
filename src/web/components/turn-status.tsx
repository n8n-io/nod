import { ChatCircleIcon, WarningCircleIcon } from '../ui/icons';
import type { ScheduleRun, TurnStatus } from '../../shared/contracts';

export const statusLabels: Record<TurnStatus, string> = {
  queued: 'Queued',
  running: 'Working',
  waiting: 'Needs your input',
  succeeded: 'Done',
  failed: 'Could not finish',
  cancelled: 'Stopped',
};

export function StatusIcon({ status }: { status: TurnStatus | 'check' }) {
  if (status === 'waiting') return <ChatCircleIcon aria-hidden="true" />;
  if (status === 'failed' || status === 'check') return <WarningCircleIcon aria-hidden="true" />;
  return null;
}

export function runState(run: ScheduleRun) {
  const result = run.status === 'succeeded' ? run.delivery?.result : undefined;
  if (result === 'blocked') return { status: 'failed', label: 'Not delivered' } as const;
  if (result === 'not_confirmed') return { status: 'failed', label: 'Not confirmed' } as const;
  if (run.status === 'succeeded' && run.error)
    return { status: 'check', label: 'Check result' } as const;
  return { status: run.status, label: statusLabels[run.status] };
}
