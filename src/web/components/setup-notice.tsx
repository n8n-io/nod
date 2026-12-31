import type { Configuration } from '../../shared/contracts';
import { Notice } from '../ui/notice';
import { useTranslation } from 'react-i18next';

export function SetupNotice({ configuration }: { configuration: Configuration }) {
  const { t } = useTranslation('common');

  if (configuration.integrationsReady) return null;
  return <Notice kind="info">{t('settings:apps.connectionsUnavailable')}</Notice>;
}
