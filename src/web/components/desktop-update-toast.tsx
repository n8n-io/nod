import { useEffect, useState } from 'react';
import {
  type DesktopUpdateStatus,
  desktopUpdateStatus,
  dismissDesktopUpdate,
  downloadDesktopUpdate,
  retryDesktopUpdate,
  subscribeDesktopUpdateStatus,
} from '../lib/desktop';
import { Button, ButtonLink } from '../ui/button';
import './desktop-update-toast.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

const DESKTOP_DOWNLOAD_URL = 'https://nod.n8n.io/docs/get-started/install-desktop/';

type Pending = { key: string; action: 'retry' | 'dismiss' };
type Failed = { key: string; message: string };

function failureHeading(phase: NonNullable<DesktopUpdateStatus['failure']>['phase']): string {
  switch (phase) {
    case 'checking':
      return i18n.t('common:desktopUpdate.failChecking');
    case 'preparing':
      return i18n.t('common:desktopUpdate.failPreparing');
    case 'downloading':
      return i18n.t('common:desktopUpdate.failDownloading');
    case 'restart':
      return i18n.t('common:desktopUpdate.failRestart');
    case 'install':
      return 'Nod could not install the update';
  }
}

export function DesktopUpdateToast() {
  const { t } = useTranslation('common');

  const [status, setStatus] = useState<DesktopUpdateStatus | undefined>();
  const [pending, setPending] = useState<Pending | undefined>();
  const [failed, setFailed] = useState<Failed | undefined>();

  useEffect(() => {
    let active = true;
    let received = false;
    const stop = subscribeDesktopUpdateStatus((next) => {
      received = true;
      setStatus(next);
    });
    void desktopUpdateStatus()?.then((initial) => {
      if (active && !received && initial) setStatus(initial);
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  const failure = status?.failure && !status.failure.dismissed ? status.failure : undefined;
  const activeKey = failure ? `failure:${failure.id}` : undefined;
  useEffect(() => {
    setFailed((current) => (current && current.key === activeKey ? current : undefined));
  }, [activeKey]);

  if (!status || !failure) return null;

  const busy = pending?.key === activeKey;
  const retrying = busy && pending?.action === 'retry';
  const dismissing = busy && pending?.action === 'dismiss';
  const run = (action: Pending['action'], work: () => Promise<void>) => {
    setPending({ key: `failure:${failure.id}`, action });
    setFailed(undefined);
    void work()
      .catch((error) => setFailed({ key: `failure:${failure.id}`, message: error.message }))
      .finally(() => setPending(undefined));
  };
  return (
    <aside className="desktop-update-toast" role="alert" aria-live="assertive">
      <div className="desktop-update-toast-content">
        <strong>{failureHeading(failure.phase)}</strong>
        <p>{failure.message}</p>
        {failed && failed.key === activeKey && <p role="alert">{failed.message}</p>}
        <div className="desktop-update-toast-actions">
          <Button
            disabled={busy || status.checking}
            onClick={() => run('retry', () => retryDesktopUpdate(failure.id))}
          >
            {retrying || status.checking ? t('common:pleaseWait') : t('common:tryAgain')}
          </Button>
          <ButtonLink
            variant="secondary"
            href={DESKTOP_DOWNLOAD_URL}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              event.preventDefault();
              void downloadDesktopUpdate().catch((error) =>
                setFailed({ key: `failure:${failure.id}`, message: error.message }),
              );
            }}
          >
            {t('common:desktopUpdate.downloadManually')}
          </ButtonLink>
          <Button
            variant="secondary"
            disabled={dismissing}
            onClick={() => run('dismiss', () => dismissDesktopUpdate(failure.id))}
          >
            {t('common:desktopUpdate.dismiss')}
          </Button>
        </div>
      </div>
    </aside>
  );
}
