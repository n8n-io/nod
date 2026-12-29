import type { ReactNode } from 'react';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import './data-sharing.css';
import { useTranslation } from 'react-i18next';

export const dataSharingDetailsUrl = 'https://nod.n8n.io/docs/trust/privacy/';

function Item({ title, state, children }: { title: string; state?: string; children: ReactNode }) {
  return (
    <li>
      <p className="data-sharing-title">
        <strong>{title}</strong>
        {state && <span>{state}</span>}
      </p>
      <p>{children}</p>
    </li>
  );
}

export function DataSharing({
  usage,
  traces,
  className,
}: {
  usage?: boolean;
  traces?: boolean;
  className?: string;
}) {
  const { t } = useTranslation('common');
  const state = (on: boolean) =>
    on ? t('settings:dataSharing.on') : t('settings:dataSharing.off');

  return (
    <Dialog>
      <DialogTrigger render={<button type="button" className={className} />}>
        {t('settings:dataSharing.open')}
      </DialogTrigger>
      <DialogContent className="data-sharing">
        <DialogTitle>{t('settings:dataSharing.open')}</DialogTitle>
        <DialogDescription>{t('settings:dataSharing.intro')}</DialogDescription>
        <ul>
          {usage !== undefined && (
            <Item title={t('settings:dataSharing.usageData')} state={state(usage)}>
              {t('settings:dataSharing.usageBody')}
            </Item>
          )}
          {traces !== undefined && (
            <Item title={t('settings:dataSharing.traces')} state={state(traces)}>
              {t('settings:dataSharing.tracesBody')}
            </Item>
          )}
          <Item title={t('settings:dataSharing.models')}>
            {t('settings:dataSharing.modelsBody')}
          </Item>
          <Item title={t('settings:dataSharing.savedSecrets')}>
            {t('settings:dataSharing.savedSecretsBody')}
          </Item>
        </ul>
        <p>{t('settings:dataSharing.composio')}</p>
        <p>{t('settings:dataSharing.regions')}</p>
        <p>{t('settings:dataSharing.email')}</p>
        <p>{t('settings:dataSharing.stops')}</p>
        <DialogActions className="data-sharing-actions">
          <a href={dataSharingDetailsUrl} target="_blank" rel="noreferrer">
            {t('settings:dataSharing.fullDetails')}
          </a>
          <DialogClose render={<Button />}>{t('settings:dataSharing.gotIt')}</DialogClose>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
