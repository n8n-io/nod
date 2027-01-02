import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/api';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { iPhoneSettingsPath, type PairedIPhone } from '../lib/desktop';
import { Button } from '../ui/button';
import { PhoneIcon, PlusIcon } from '../ui/common-icons';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { SettingRow } from '../ui/setting-row';
import { PhoneDownload } from './phone-download';
import { SubpageHeading, SubpageLink } from './settings-subpage';
import './phone-pairing.css';

function onPhonePage() {
  return Boolean(window.nodPairing) && location.pathname + location.search === iPhoneSettingsPath;
}

export function usePairingPage(titleId: string) {
  const [shown, setShown] = useState(onPhonePage);
  const previous = useRef(shown);
  useEffect(() => {
    const update = () => setShown(onPhonePage());
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  useLayoutEffect(() => {
    if (shown === previous.current) return;
    previous.current = shown;
    if (location.pathname !== '/settings') return;
    const heading = document.getElementById(titleId);
    if (shown) {
      heading?.closest('.settings-scroll')?.scrollTo({ top: 0 });
      heading?.focus({ preventScroll: true });
    } else {
      document.querySelector<HTMLElement>(`[data-subpage="${iPhoneSettingsPath}"]`)?.focus();
    }
  }, [shown, titleId]);
  return shown;
}

export function PairingSetting() {
  return (
    <SubpageLink
      label="Nod on iPhone"
      description="Pair an iPhone or manage access to this workspace."
      value="Manage iPhones"
      path={iPhoneSettingsPath}
    />
  );
}

export function PairingPage({
  titleId,
  pairing,
}: {
  titleId: string;
  pairing: NonNullable<Window['nodPairing']>;
}) {
  const [devices, setDevices] = useState<PairedIPhone[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState(false);
  const format = useDateFormat();
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      try {
        const list = await pairing.devices();
        if (request !== revision) return;
        const focused = document.activeElement?.getAttribute('data-phone');
        if (focused && !list.some(({ id }) => id === focused)) addButton.current?.focus();
        setDevices(list);
        setError('');
      } catch (cause) {
        if (request === revision) setError(`Couldn’t load paired iPhones. ${errorMessage(cause)}`);
      }
    };
    const unsubscribe = pairing.onChange(refresh);
    void refresh();
    return () => {
      revision++;
      unsubscribe();
    };
  }, [pairing, attempt]);

  async function open(id?: string) {
    setOpening(true);
    setError('');
    try {
      if (id) await pairing.confirmRevoke(id);
      else await pairing.open();
    } catch (cause) {
      setError(`Couldn’t open iPhone settings. ${errorMessage(cause)}`);
    } finally {
      setOpening(false);
    }
  }

  return (
    <>
      <SubpageHeading
        title="Nod on iPhone"
        titleId={titleId}
        parent="General"
        parentPath="/settings"
      />
      <section className="account-region">
        <h3>Paired iPhones</h3>
        {error && (
          <Notice>
            {error}
            <Button
              variant="ghost"
              onClick={() => {
                setError('');
                setAttempt(attempt + 1);
              }}
            >
              Refresh list
            </Button>
          </Notice>
        )}
        {!devices && !error && <Loading label="Loading paired iPhones…" />}
        {devices?.map(({ id, pairedAt, workspace }) => {
          const label = `iPhone · ${id.slice(0, 6).toUpperCase()}`;
          return (
            <SettingRow
              key={id}
              className="phone-device"
              label={
                <span className="phone-label">
                  <PhoneIcon size="nav" aria-hidden="true" />
                  {label}
                </span>
              }
              description={
                <>
                  {workspace ? 'Workspace access' : 'Chat only'} · Paired{' '}
                  {formatDateTime(pairedAt, format)}
                  {!workspace && (
                    <span className="phone-upgrade">
                      For workspace access, revoke access and pair this iPhone again.
                    </span>
                  )}
                </>
              }
            >
              <Button
                variant="secondary"
                disabled={opening}
                data-phone={id}
                aria-haspopup="dialog"
                aria-label={`Revoke access for ${label}`}
                onClick={() => open(id)}
              >
                Revoke access
              </Button>
            </SettingRow>
          );
        })}
        {devices?.length === 0 && (
          <SettingRow
            label="No iPhones paired"
            description="Continue your chats and check on tasks from your iPhone."
          />
        )}
        <div className="phone-add">
          {devices && (
            <Button
              ref={addButton}
              disabled={opening}
              aria-haspopup="dialog"
              onClick={() => open()}
            >
              <PlusIcon size="nav" aria-hidden="true" />
              {devices.length ? 'Pair another iPhone' : 'Pair iPhone'}
            </Button>
          )}
          <PhoneDownload />
        </div>
      </section>
    </>
  );
}
