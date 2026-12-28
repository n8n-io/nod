import { ChatCircleIcon, WarningCircleIcon } from '../ui/icons';
import type { TurnStatus } from '../../shared/contracts';
import i18n from '../lib/i18n';

export const statusLabels: Record<TurnStatus, string> = {
  queued: i18n.t('common:turnStatus.queued'),
  running: i18n.t('common:turnStatus.running'),
  waiting: i18n.t('common:turnStatus.waiting'),
  succeeded: i18n.t('common:turnStatus.succeeded'),
  failed: i18n.t('common:turnStatus.failed'),
  cancelled: i18n.t('common:turnStatus.cancelled'),
};

export function StatusIcon({ status }: { status: TurnStatus | 'check' }) {
  if (status === 'waiting') return <ChatCircleIcon aria-hidden="true" />;
  if (status === 'failed' || status === 'check') return <WarningCircleIcon aria-hidden="true" />;
  return null;
}
