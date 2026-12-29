import { ChatCircleIcon, WarningCircleIcon } from '../ui/icons';
import type { TurnStatus } from '../../shared/contracts';
import type { TFunction } from 'i18next';

export const statusLabelKeys: Record<TurnStatus, string> = {
  queued: 'common:turnStatus.queued',
  running: 'common:turnStatus.running',
  waiting: 'common:turnStatus.waiting',
  succeeded: 'common:turnStatus.succeeded',
  failed: 'common:turnStatus.failed',
  cancelled: 'common:turnStatus.cancelled',
};

export function statusLabel(status: TurnStatus, t: TFunction<'common'>) {
  return t(statusLabelKeys[status]);
}

export function StatusIcon({ status }: { status: TurnStatus | 'check' }) {
  if (status === 'waiting') return <ChatCircleIcon aria-hidden="true" />;
  if (status === 'failed' || status === 'check') return <WarningCircleIcon aria-hidden="true" />;
  return null;
}
