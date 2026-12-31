import { useEffect, useId, useRef, useState } from 'react';
import { ChromeBrowserSettings, ChromeWebsites, useChromeBrowser } from './chrome-browser-settings';
import { SubpageHeading, SubpageLink } from './settings-subpage';
import { XIcon } from '../ui/icons';
import { Switch } from '../ui/switch';
import { SettingRow } from '../ui/setting-row';
import { Button, ButtonLink } from '../ui/button';
import { Notice } from '../ui/notice';
import { api, errorMessage, post } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
import './computer-use-settings.css';
import { useTranslation } from 'react-i18next';

type Permission = 'granted' | 'denied' | 'not_required' | 'unknown';
type Status = {
  available: boolean;
  platform: string;
  enabled: boolean;
  keptOut: string[];
  permissions: {
    accessibility: Permission;
    screen: Permission;
    ready: boolean;
    sandboxed: boolean;
  };
};
type View = 'main' | 'blocked-apps' | 'websites';
const path = '/api/computer-use';
const namesPath = '/api/computer-use/kept-out-names';
const page = '/settings/computer-use';
const viewPath = (view: View) => (view === 'main' ? page : `${page}?view=${view}`);

function currentView(): View {
  const { pathname, search } = window.location;
  if (pathname !== page) return 'main';
  return (
    (['blocked-apps', 'websites'] as const).find((view) => search === `?view=${view}`) ?? 'main'
  );
}

function useStatus() {
  const { data, error: loadError, update, refresh } = usePageData<Status>(path);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(request: () => Promise<Status>) {
    setBusy(true);
    setError('');
    try {
      const saved = await request();
      update(() => saved);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return { data, loadError, refresh, busy, error, setError, save };
}

export function ComputerUseSettings({ hidden, titleId }: { hidden: boolean; titleId: string }) {
  const { t } = useTranslation('common');
  const [view, setView] = useState(currentView);
  const container = useRef<HTMLDivElement>(null);
  const shown = useRef(view);
  const computer = useStatus();
  const chrome = useChromeBrowser();
  useEffect(() => {
    const update = () => {
      if (window.location.pathname === page) setView(currentView());
    };
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  useEffect(() => {
    const previous = shown.current;
    if (previous === view) return;
    shown.current = view;
    if (hidden) return;
    container.current?.closest('.settings-scroll')?.scrollTo({ top: 0 });
    const target =
      view === 'main'
        ? container.current?.querySelector<HTMLElement>(`[data-subpage="${viewPath(previous)}"]`)
        : container.current?.querySelector<HTMLElement>('h2');
    target?.focus();
  }, [view, hidden]);

  if (view !== 'main')
    return (
      <div ref={container}>
        <SubpageHeading
          title={
            view === 'websites'
              ? t('settings:chromeBrowser.websites')
              : t('settings:computerUse.keptOut')
          }
          titleId={titleId}
          parent={t('settings:sections.computer')}
          parentPath={page}
        />
        {view === 'websites' ? (
          <ChromeWebsites chrome={chrome} />
        ) : (
          <BlockedApps computer={computer} />
        )}
      </div>
    );

  const unavailable = computer.data?.available === false && chrome.data?.available === false;
  return (
    <div ref={container}>
      <h2 className="settings-page-title computer-use-title" id={titleId} tabIndex={-1}>
        {t('settings:sections.computer')}
      </h2>
      <p className="computer-use-intro">{t('settings:computerUse.intro')}</p>
      {unavailable ? (
        <section className="account-region">
          <SettingRow
            label={t('settings:computerUse.desktopApp')}
            description={t('settings:computerUse.desktopOnly')}
          >
            <ButtonLink
              variant="secondary"
              href="https://nod.n8n.io/docs/get-started/install-desktop/"
              target="_blank"
              rel="noreferrer"
            >
              {t('settings:computerUse.getDesktopApp')}
            </ButtonLink>
          </SettingRow>
        </section>
      ) : (
        <>
          <AppsSettings computer={computer} />
          <ChromeBrowserSettings chrome={chrome} websitesPath={viewPath('websites')} />
        </>
      )}
    </div>
  );
}

function AppsSettings({ computer }: { computer: ReturnType<typeof useStatus> }) {
  const { t } = useTranslation('common');

  const id = useId();
  const { data, loadError, refresh, busy, error, setError, save } = computer;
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

  const mac = data.platform === 'darwin';
  const label = mac ? t('settings:computerUse.allowMac') : t('settings:computerUse.allowOther');
  const fileManager = mac
    ? t('settings:computerUse.fileManagerMac')
    : data.platform === 'win32'
      ? t('settings:computerUse.fileManagerWindows')
      : t('settings:computerUse.fileManagerOther');
  const allow = (which: 'accessibility' | 'screen', name: string) => (
    <Button
      variant="secondary"
      disabled={busy}
      aria-label={t('settings:computerUse.openSettingsFor', { name })}
      onClick={() => void save(() => post<Status>(`${path}/permission`, { which }))}
    >
      {t('settings:computerUse.openSettings')}
    </Button>
  );
  const screen = (
    <SettingRow
      label={
        <>
          {t('settings:computerUse.screen')}{' '}
          <span className="computer-use-optional">· {t('settings:computerUse.optional')}</span>
        </>
      }
      description={`${t('settings:computerUse.screenHint')}${t('settings:computerUse.macRestart')}`}
    >
      {allow('screen', t('settings:computerUse.screen'))}
    </SettingRow>
  );
  const needsAccessibility = mac && data.permissions.accessibility !== 'granted';
  const needsScreen = mac && data.permissions.screen !== 'granted';

  return (
    <section className="account-region" aria-labelledby={id}>
      <h3 id={id}>
        {mac ? t('settings:computerUse.macApps') : t('nav:apps')}
        <span className="computer-use-experimental">{t('settings:computerUse.experimental')}</span>
      </h3>
      <SettingRow
        label={label}
        description={t('settings:computerUse.description', { fileManager })}
      >
        <Switch
          checked={data.enabled}
          readOnly={busy}
          aria-label={label}
          onCheckedChange={(enabled) =>
            void save(() =>
              api<Status>(path, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
            )
          }
        />
      </SettingRow>
      {data.enabled && (
        <>
          {data.platform === 'linux' && !data.permissions.ready && (
            <Notice kind="info">
              {data.permissions.sandboxed
                ? t('settings:computerUse.flatpak')
                : t('settings:computerUse.linuxAccessibility')}
            </Notice>
          )}
          {needsAccessibility && (
            <div className="computer-use-card">
              <SettingRow
                label={t('settings:computerUse.allowNodSystem')}
                description={t('settings:computerUse.systemSettingsHint')}
              />
              <SettingRow
                label={
                  <>
                    {t('settings:computerUse.accessibility')}{' '}
                    <span className="computer-use-optional">
                      · {t('settings:computerUse.required')}
                    </span>
                  </>
                }
                description={t('settings:computerUse.accessibilityHint')}
              >
                {allow('accessibility', t('settings:computerUse.accessibility'))}
              </SettingRow>
              {needsScreen && screen}
            </div>
          )}
          {!needsAccessibility && needsScreen && screen}
        </>
      )}
      {(data.enabled || data.keptOut.length > 0) && (
        <SubpageLink
          label={t('settings:computerUse.keptOut')}
          description={t('settings:computerUse.keptOutDescription')}
          value={data.keptOut.length ? `${data.keptOut.length}` : t('common:feedback.none')}
          path={viewPath('blocked-apps')}
        />
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </section>
  );
}

function BlockedApps({ computer }: { computer: ReturnType<typeof useStatus> }) {
  const { t } = useTranslation('common');
  const { data, loadError, busy, error, setError, save } = computer;
  const names = usePageData<{ names: Record<string, string> }>(namesPath).data?.names;
  const apps = (data?.keptOut ?? []).map((bundle) => ({ bundle, name: names?.[bundle] ?? bundle }));
  return (
    <>
      <p className="computer-use-intro">{t('settings:computerUse.keptOutHint')}</p>
      {loadError && <Notice>{loadError}</Notice>}
      {data && (
        <div className="computer-use-card">
          {!data.keptOut.length && (
            <SettingRow compact label={t('settings:computerUse.noBlockedApps')} />
          )}
          {apps.map(({ bundle, name: shownName }) => {
            const shared = apps.some((app) => app.bundle !== bundle && app.name === shownName);
            const name = shared
              ? t('settings:computerUse.blockedAppName', { name: shownName, bundle })
              : shownName;
            return (
              <SettingRow key={bundle} compact label={name}>
                <Button
                  variant="ghost"
                  square
                  aria-label={t('settings:computerUse.useAgain', { app: name })}
                  disabled={busy}
                  onClick={() =>
                    void save(() =>
                      api<Status>(`${path}/keep-out`, {
                        method: 'DELETE',
                        body: JSON.stringify({ bundle }),
                      }),
                    )
                  }
                >
                  <XIcon size="sm" aria-hidden="true" />
                </Button>
              </SettingRow>
            );
          })}
        </div>
      )}
      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </>
  );
}
