import { type FormEvent, useEffect, useId, useState } from 'react';
import { SubpageLink } from './settings-subpage';
import { XIcon } from '../ui/icons';
import { Switch } from '../ui/switch';
import { SettingRow } from '../ui/setting-row';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import Select, { type SelectOption } from '../ui/select';
import { api, errorMessage, post } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
import { Trans, useTranslation } from 'react-i18next';

export type ChromeBrowserStatus = {
  available: boolean;
  enabled: boolean;
  allowAllSites: boolean;
  chromeInstalled: boolean;
  nativeHostRegistered: boolean;
  connected: boolean;
  extensionVersion: string | null;
  profileName: string | null;
  activeTab: { tabId: number; url: string; host: string; title: string } | null;
  bridgeError?: string | null;
  extensionError?: string | null;
  allowedHosts: string[];
  onceHosts: string[];
};

const chromeBrowserPath = '/api/chrome-browser';

export function useChromeBrowser() {
  const {
    data,
    error: loadError,
    update,
    refresh,
  } = usePageData<ChromeBrowserStatus>(chromeBrowserPath);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(request: () => Promise<ChromeBrowserStatus>): Promise<boolean> {
    setBusy(true);
    setError('');
    try {
      const saved = await request();
      update(() => saved);
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const change = (values: { enabled: boolean } | { allowAllSites: boolean }) =>
    save(() =>
      api<ChromeBrowserStatus>(chromeBrowserPath, {
        method: 'PATCH',
        body: JSON.stringify(values),
      }),
    );

  return { data, loadError, refresh, busy, error, setError, save, change };
}

export function ChromeBrowserSettings({
  chrome,
  websitesPath,
}: {
  chrome: ReturnType<typeof useChromeBrowser>;
  websitesPath: string;
}) {
  const { t } = useTranslation('common');

  const id = useId();
  const { data, loadError, refresh, busy, error, setError, save, change } = chrome;
  const [connecting, setConnecting] = useState<'' | 'waiting' | 'install'>('');

  useEffect(() => {
    if (!connecting || data?.connected) {
      if (data?.connected && connecting) setConnecting('');
      return;
    }
    const timer = window.setInterval(() => {
      void refresh();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [connecting, data?.connected, refresh]);

  if (!data)
    return loadError ? (
      <section className="account-region">
        <Notice>{loadError}</Notice>
        <Button variant="secondary" onClick={() => void refresh()}>
          {t('settings:dialog.tryAgain')}
        </Button>
      </section>
    ) : null;
  if (!data.available) return null;

  async function connect() {
    setConnecting('waiting');
    const ok = await save(async () => {
      const saved = await post<ChromeBrowserStatus & { opened: boolean }>(
        `${chromeBrowserPath}/connect`,
        {},
      );
      if (saved.opened) setConnecting('install');
      return saved;
    });
    if (!ok) setConnecting('');
  }

  const connection = data.connected
    ? data.profileName
      ? t('settings:chromeBrowser.connected', { profile: data.profileName })
      : t('settings:chromeBrowser.connectedPlain')
    : data.bridgeError
      ? t('settings:chromeBrowser.bridgeError', { error: data.bridgeError })
      : !data.chromeInstalled
        ? t('settings:chromeBrowser.notDetected')
        : connecting === 'waiting'
          ? t('settings:chromeBrowser.waiting')
          : t('settings:chromeBrowser.installOnce');

  return (
    <section className="account-region" aria-labelledby={id}>
      <h3 id={id}>{t('settings:chromeBrowser.defaultProfile')}</h3>
      <SettingRow
        label={t('settings:chromeBrowser.useChrome')}
        description={t('settings:chromeBrowser.hint')}
      >
        <Switch
          checked={data.enabled}
          readOnly={busy}
          aria-label={t('settings:chromeBrowser.useChrome')}
          onCheckedChange={(enabled) => void change({ enabled })}
        />
      </SettingRow>
      {data.enabled && (
        <>
          {data.activeTab && (
            <div className="computer-use-active">
              <span>
                {t('settings:chromeBrowser.activeTab', {
                  site: data.activeTab.host || data.activeTab.url,
                })}
              </span>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void save(() => post<ChromeBrowserStatus>(`${chromeBrowserPath}/stop`, {}))
                }
              >
                {t('settings:chromeBrowser.stop')}
              </Button>
            </div>
          )}
          <SettingRow label={t('settings:chromeBrowser.extension')} description={connection}>
            {data.connected ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void save(() => post<ChromeBrowserStatus>(`${chromeBrowserPath}/disconnect`, {}))
                }
              >
                {t('settings:chromeBrowser.disconnect')}
              </Button>
            ) : (
              <Button
                variant="secondary"
                disabled={busy || !data.chromeInstalled}
                onClick={() => void connect()}
              >
                {connecting === 'install'
                  ? t('settings:chromeBrowser.openFolderAgain')
                  : connecting
                    ? t('settings:chromeBrowser.connecting')
                    : t('settings:chromeBrowser.connectChrome')}
              </Button>
            )}
          </SettingRow>
          {connecting && !data.connected && (
            <div className="computer-use-steps">
              {connecting === 'install' && (
                <ol>
                  <li>
                    <Trans
                      i18nKey="settings:chromeBrowser.developerModeInstructions"
                      components={{ 0: <code />, 1: <strong /> }}
                    />
                  </li>
                  <li>
                    <Trans
                      i18nKey="settings:chromeBrowser.dragExtensionInstructions"
                      components={{ 0: <strong /> }}
                    />
                  </li>
                </ol>
              )}
              <p>
                <Trans
                  i18nKey="settings:chromeBrowser.reconnectInstructions"
                  components={{ 0: <strong /> }}
                  values={{ reconnect: t('common:failure.reconnect') }}
                />
              </p>
            </div>
          )}
          {data.extensionError && <Notice>{data.extensionError}</Notice>}
          <SubpageLink
            label={t('settings:chromeBrowser.websites')}
            description={t('settings:chromeBrowser.websitesHint')}
            value={
              data.allowAllSites
                ? t('settings:chromeBrowser.allPublic')
                : t('settings:chromeBrowser.allowedCount', { count: data.allowedHosts.length })
            }
            path={websitesPath}
          />
        </>
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </section>
  );
}

export function ChromeWebsites({ chrome }: { chrome: ReturnType<typeof useChromeBrowser> }) {
  const { t } = useTranslation('common');

  const { data, loadError, busy, error, setError, save, change } = chrome;
  const [host, setHost] = useState('');
  const siteChoices: readonly SelectOption<'allowed' | 'all'>[] = [
    { value: 'allowed', label: t('settings:chromeBrowser.onlyAllowed') },
    { value: 'all', label: t('settings:chromeBrowser.allPublicWebsites') },
  ];

  async function add(event: FormEvent) {
    event.preventDefault();
    const trimmed = host.trim();
    if (!trimmed || busy) return;
    const added = await save(() =>
      post<ChromeBrowserStatus>(`${chromeBrowserPath}/allow-host`, {
        host: trimmed,
        mode: 'always',
      }),
    );
    if (added) setHost('');
  }

  return (
    <>
      <p className="computer-use-intro">{t('settings:chromeBrowser.websitesIntro')}</p>
      {loadError && <Notice>{loadError}</Notice>}
      {data && (
        <SettingRow label={t('settings:chromeBrowser.workOn')}>
          <Select
            options={siteChoices}
            value={data.allowAllSites ? 'all' : 'allowed'}
            disabled={busy || !data.available}
            aria-label={t('settings:chromeBrowser.websitesAria')}
            onValueChange={(value) => void change({ allowAllSites: value === 'all' })}
          />
        </SettingRow>
      )}
      {data && !data.allowAllSites && (
        <div className="computer-use-card">
          <form className="computer-use-add" onSubmit={(event) => void add(event)}>
            <Input
              type="text"
              value={host}
              disabled={busy}
              placeholder="example.com"
              aria-label={t('settings:chromeBrowser.domainAria')}
              onChange={(event) => setHost(event.target.value)}
            />
            <Button type="submit" variant="secondary" disabled={busy || !host.trim()}>
              {t('vault:add')}
            </Button>
          </form>
          {data.allowedHosts.map((allowed) => (
            <SettingRow key={allowed} compact label={allowed}>
              <Button
                variant="ghost"
                square
                aria-label={t('settings:chromeBrowser.removeAccess', { host: allowed })}
                disabled={busy}
                onClick={() =>
                  void save(() =>
                    api<ChromeBrowserStatus>(`${chromeBrowserPath}/allow-host`, {
                      method: 'DELETE',
                      body: JSON.stringify({ host: allowed }),
                    }),
                  )
                }
              >
                <XIcon size="sm" aria-hidden="true" />
              </Button>
            </SettingRow>
          ))}
        </div>
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </>
  );
}
