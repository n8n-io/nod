import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import {
  chooseDesktopComputerFolder,
  desktopStatus,
  importDesktopRuntime,
  installDesktopWsl,
  resetDesktopComputer,
  retryDesktopComputer,
  subscribeDesktopStatus,
  type DesktopStatus,
} from '../lib/desktop';
import { useTranslation } from 'react-i18next';

function specificAction(runtime: NonNullable<DesktopStatus['runtime']>) {
  if (runtime.needsWsl)
    return { labelKey: 'common:computer.installWsl', run: installDesktopWsl };
  if (runtime.needsStorage)
    return { labelKey: 'common:computer.chooseFolder', run: chooseDesktopComputerFolder };
  if (runtime.needsRuntimeArchive)
    return { labelKey: 'common:computer.chooseRuntime', run: importDesktopRuntime };
}

export function ComputerNotice() {
  const { t } = useTranslation('common');

  const [status, setStatus] = useState<DesktopStatus>();
  const [dismissed, setDismissed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    let received = false;
    const receive = (value: DesktopStatus) => {
      received = true;
      setStatus(value);
      if (value.runtime?.phase === 'ready' && !value.runtime.notice) setDismissed(undefined);
    };
    const unsubscribe = subscribeDesktopStatus(receive);
    void desktopStatus()
      ?.then((value) => {
        if (!received) receive(value);
      })
      .catch(() => {});
    return unsubscribe;
  }, []);

  const runtime = status?.runtime;
  const notice = runtime?.phase === 'ready' ? runtime.notice : undefined;
  if (notice && status?.phase === 'ready' && dismissed !== notice)
    return (
      <aside
        className="desktop-update-toast"
        role="status"
        aria-label={t('common:computer.computerAria')}
      >
        <div className="desktop-update-toast-content">
          <strong>Nod’s private computer changed</strong>
          <p>{notice}</p>
          <div className="desktop-update-toast-actions">
            <Button type="button" variant="secondary" onClick={() => setDismissed(notice)}>
              {t('common:ok')}
            </Button>
          </div>
        </div>
      </aside>
    );
  if (status?.phase !== 'ready' || runtime?.phase !== 'error') return null;
  const message = runtime.message ?? '';
  const specific = specificAction(runtime);
  const specificLabel = specific ? t(specific.labelKey) : undefined;
  const cause = [
    runtime.failure?.code ?? message.replace(/[\da-f]{6,}|\d+/gi, ''),
    runtime.failure?.wslCode,
    runtime.reason,
    specificLabel,
  ].join('|');
  if (dismissed === cause) return null;

  const act = (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(undefined);
    void action()
      .catch((error: Error) => setFailed(error.message))
      .finally(() => setBusy(false));
  };

  return (
    <aside
      className="desktop-update-toast"
      role="status"
      aria-label={t('common:computer.computerAria')}
    >
      <div className="desktop-update-toast-content">
        <strong>{t('common:computer.unavailableTitle')}</strong>
        <p role="alert">{message}</p>
        <p>{t('common:computer.keepWorking')}</p>
        {failed && <p role="alert">{failed}</p>}
        <div className="desktop-update-toast-actions">
          {specific && (
            <Button type="button" disabled={busy} onClick={() => act(specific.run)}>
              {busy ? t('common:pleaseWait') : specificLabel}
            </Button>
          )}
          <Button
            type="button"
            variant={specific ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => act(retryDesktopComputer)}
          >
            {busy && !specific ? t('common:pleaseWait') : t('common:tryAgain')}
          </Button>
          {runtime.needsComputerReset && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => act(resetDesktopComputer)}
            >
              {t('common:computer.resetComputer')}
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setDismissed(cause)}>
            {t('common:notNow')}
          </Button>
        </div>
      </div>
    </aside>
  );
}
