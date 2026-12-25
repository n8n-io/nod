import { ChatCircleIcon, WarningCircleIcon } from '../ui/icons';
import type { TurnStatus } from '../../shared/contracts';

export const statusLabelKeys: Record<TurnStatus, string> = {
  queued: 'common:turnStatus.queued',
  running: 'common:turnStatus.running',
  waiting: 'common:turnStatus.waiting',
  succeeded: 'common:turnStatus.succeeded',
  failed: 'common:turnStatus.failed',
  cancelled: 'common:turnStatus.cancelled',
};

export function StatusIcon({ status }: { status: TurnStatus }) {
  if (status === 'waiting') return <ChatCircleIcon aria-hidden="true" />;
  if (status === 'failed') return <WarningCircleIcon aria-hidden="true" />;
  return null;
}
