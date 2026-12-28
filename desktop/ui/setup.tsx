import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Progress } from './progress';
import { PasswordInput } from '../../src/web/ui/password-input';
import { Welcome, WelcomeNote } from '../../src/web/pages/onboarding/steps/welcome';
import { OnboardingFrame } from '../../src/web/pages/onboarding/frame';
import { StartupFeedback } from './feedback';
import {
  applyPreferences,
  setStartupServerText,
  desktopBridge,
  firstSetup,
  parameters,
  type Launcher,
  type Status,
  type WelcomeChoice,
  type StartupState,
} from './startup';
import '../../src/web/theme.css';
import '../../src/web/ui/motion.css';
import '../../src/web/components/setup-progress.css';
import '../../src/web/ui/focus.css';
import '../../src/web/ui/button.css';
import '../../src/web/ui/password-input.css';
import '../../src/web/ui/text-link.css';
import '../../src/web/ui/dialog.css';
import '../../src/web/components/data-sharing.css';
import '../../src/web/pages/onboarding/onboarding.css';
import '../../src/web/pages/onboarding/steps/welcome.css';
import './styles.css';
import { IcuTrans, useTranslation } from 'react-i18next';
import { i18nReady, syncUiLanguage } from '../../src/web/lib/i18n';
import { serverText } from '../../src/web/lib/server-text';

const desktop = desktopBridge();
setStartupServerText(serverText);
const selfHostGuide = 'https://nod.n8n.io/docs/deploy/self-host/';
const cloudGuide = 'https://nod.n8n.io/docs/deploy/cloud-vm/';
function applyDesktopPreferences(value: Parameters<typeof applyPreferences>[0]) {
  applyPreferences(value);
  void syncUiLanguage(value.language);
}
function OnboardingSetup() {
  const { t } = useTranslation('common');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void desktop
      .getPreferences()
      .then((value) => {
        if (active) applyDesktopPreferences(value);
      })
      .catch(() => {});
    const unsubscribe = desktop.onPreferences(applyDesktopPreferences);
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('desktop:setup.openFailed'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <div className="titlebar" aria-hidden="true" />
      <OnboardingFrame
        step="welcome"
        footer={
          <div className="setup-entry-actions">
            <button
              className="server-entry"
              type="button"
              disabled={busy || !desktop}
              onClick={() => void run(() => desktop!.closeConnectionSettings())}
            >
              {t('desktop:setup.backToNod')}
            </button>
            <button
              className="server-entry"
              type="button"
              disabled={busy || !desktop}
              onClick={() => void run(() => desktop!.openConnectionSettings())}
            >
              {parameters.get('remote') === 'true'
                ? t('desktop:setup.changeServer')
                : t('desktop:setup.connectServer')}
            </button>
          </div>
        }
      >
        <div className="ob-screen" inert={busy || !desktop} aria-busy={busy}>
          <Welcome
            arrived="forward"
            local={parameters.get('remote') !== 'true'}
            actionLabel={t('desktop:setup.continue')}
            onNext={() => {
              if (desktop) void run(() => desktop.continueOnboarding());
            }}
            onBack={() => {
              if (desktop) void run(() => desktop.closeConnectionSettings());
            }}
          />
        </div>
        {error && (
          <p className="ob-native-error" role="alert">
            {error}
          </p>
        )}
      </OnboardingFrame>
    </>
  );
}

function ConnectionSetup() {
  const { t } = useTranslation('common');

  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void Promise.all([desktop.getConnection(), desktop.getPreferences()])
      .then(([connection, preferences]) => {
        if (!active) return;
        setUrl(connection.url);
        setConnected(Boolean(connection.url));
        applyDesktopPreferences(preferences);
      })
      .catch(() => {
        if (active) setError(t('desktop:setup.connectionLoadFailed'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  async function connect(local = false) {
    if (!desktop || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await desktop.saveConnection(local ? null : { url, token });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('desktop:setup.connectionSaveFailed'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <div className="titlebar" aria-hidden="true" />
      <main className="server-setup">
        <form
          className="server-form"
          onSubmit={(event) => {
            event.preventDefault();
            void connect();
          }}
        >
          <h1>{t('desktop:setup.title')}</h1>
          <p>{t('desktop:setup.description')}</p>
          <ul className="server-modes">
            <li>
              <strong>{t('desktop:setup.onComputer')}</strong>
              <span>{t('desktop:setup.onComputerBody')}</span>
            </li>
            <li>
              <strong>{t('desktop:setup.onServer')}</strong>
              <span>{t('desktop:setup.onServerBody')}</span>
            </li>
          </ul>
          <label htmlFor="server-address">{t('desktop:setup.serverAddress')}</label>
          <input
            id="server-address"
            type="url"
            placeholder="https://nod.example.com"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            autoComplete="url"
            spellCheck={false}
            required
            disabled={busy || loading}
            aria-describedby="server-address-help"
          />
          <p id="server-address-help" className="server-help">
            <IcuTrans
              i18nKey="desktop:setup.serverAddressHelp"
              t={t}
              defaultTranslation="Use the server’s HTTPS address. Through an SSH tunnel, use <0>http://localhost:&lt;port&gt;</0> with the tunnel’s local port, 4310 by default."
              content={[{ type: 'code' }]}
            />
          </p>
          <label htmlFor="server-token">{t('desktop:setup.authenticationToken')}</label>
          <PasswordInput
            id="server-token"
            revealLabel={t('desktop:setup.authenticationTokenLower')}
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy || loading}
            aria-describedby="server-token-help"
          />
          <p id="server-token-help" className="server-help">
            {t('desktop:setup.tokenHelp')}
          </p>
          {error && (
            <p className="server-error" role="alert">
              {error}
            </p>
          )}
          <button className="server-connect" type="submit" disabled={busy || loading}>
            {busy ? t('desktop:setup.connecting') : t('desktop:setup.connectRestart')}
          </button>
          <p className="server-help">
            {connected ? t('desktop:setup.connectedLocal') : t('desktop:setup.localUnchanged')}
          </p>
          <p className="server-help">
            <IcuTrans
              i18nKey="desktop:setup.serverLinks"
              t={t}
              defaultTranslation="Need a server? <0>Host your own server</0> or <1>run Nod on a cloud VM</1>."
              content={[
                {
                  type: 'a',
                  props: {
                    className: 'ob-link',
                    href: selfHostGuide,
                    target: '_blank',
                    rel: 'noreferrer',
                  },
                },
                {
                  type: 'a',
                  props: {
                    className: 'ob-link',
                    href: cloudGuide,
                    target: '_blank',
                    rel: 'noreferrer',
                  },
                },
              ]}
            />
          </p>
          <div className="server-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void desktop?.closeConnectionSettings()}
            >
              {t('desktop:setup.back')}
            </button>
            {connected && (
              <button type="button" disabled={busy || loading} onClick={() => void connect(true)}>
                {t('desktop:setup.useComputer')}
              </button>
            )}
          </div>
        </form>
      </main>
    </>
  );
}

function Startup({ state, launcher }: { state: StartupState; launcher: Launcher }) {
  const { t } = useTranslation('common');

  const { status, settingsError, welcome } = state;
  const runtime = status.runtime;
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [reportError, setReportError] = useState('');
  const [welcomeStep, setWelcomeStep] = useState<'welcome' | 'waiting'>('welcome');
  const [welcomeError, setWelcomeError] = useState('');
  const pending = useRef(false);
  const recoveryPending = useRef(false);

  useEffect(() => {
    if (welcomeStep !== 'waiting' || !status.engineReady || welcome?.continued !== false) return;
    void saveWelcome({ ...welcome, continued: true }).catch(() => {});
  }, [welcomeStep, status.engineReady]);

  async function run(action: () => Promise<Status | void>) {
    if (recoveryPending.current) return;
    recoveryPending.current = true;
    setRecovering(true);
    try {
      const value = await action();
      if (value) launcher.update({ status: value });
    } catch (cause) {
      launcher.update({
        status: {
          ...launcher.read().status,
          phase: 'error',
          unlockingKeys: false,
          error: cause instanceof Error ? cause.message : t('desktop:startup.couldNotStart'),
        },
      });
    } finally {
      recoveryPending.current = false;
      setRecovering(false);
    }
  }

  async function saveWelcome(choice: WelcomeChoice) {
    if (!desktop || pending.current) return;
    pending.current = true;
    setBusy(true);
    setWelcomeError('');
    try {
      const saved = await desktop.saveSettings({ welcome: choice });
      launcher.update({ welcome: saved.welcome ?? choice, localChoiceSaved: true });
      if (choice.continued) await desktop.prepare();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : t('desktop:setup.choiceSaveFailed');
      setWelcomeError(message);
      if (choice.continued) launcher.update({ status: { phase: 'error', error: message } });
      throw cause;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const working = busy || recovering;
  const { failure, updating, content } = launcher.progressView(state, working);
  if (updating) return <Progress updating {...content} />;
  if (firstSetup && welcome && welcomeStep !== 'waiting' && !welcome.continued)
    return (
      <>
        <div className="titlebar" aria-hidden="true" />
        <OnboardingFrame
          step={welcomeStep}
          footer={
            <>
              <button
                className="server-entry"
                type="button"
                onClick={() => void desktop?.openConnectionSettings()}
              >
                {t('desktop:setup.connectServer')}
              </button>
              <WelcomeNote />
            </>
          }
        >
          <div className="ob-screen" inert={busy} aria-busy={busy}>
            <Welcome
              local
              note={false}
              usageShared={welcome.usageData}
              traces={{ enabled: false, onChange: () => Promise.resolve() }}
              arrived="forward"
              onBack={() => {}}
              onNext={() =>
                void run(async () => {
                  await saveWelcome({ ...welcome, continued: false });
                  setWelcomeStep('waiting');
                  return desktop?.prepare();
                })
              }
            />
          </div>
          {welcomeError && (
            <p className="ob-native-error" role="alert">
              {welcomeError}
            </p>
          )}
        </OnboardingFrame>
      </>
    );

  const retry = () =>
    run(async () => {
      if (!desktop) return;
      if (failure?.needsServerConnection) {
        await desktop.openConnectionSettings();
        return;
      }
      if (settingsError || (firstSetup && !welcome)) {
        const [preferences, settings] = await Promise.all([
          desktop.getPreferences(),
          desktop.getSettings(),
        ]);
        applyDesktopPreferences(preferences);
        launcher.update({
          settingsError: '',
          ...(firstSetup && {
            localChoiceSaved: Boolean(settings.welcome),
            welcome: settings.welcome ?? { usageData: true, continued: false },
          }),
        });
      }
      if (firstSetup && !launcher.read().localChoiceSaved) return;
      return desktop.prepare({ retry: true });
    });

  return (
    <Progress {...content} onConnect={() => void desktop?.openConnectionSettings()}>
      {failure && desktop && (
        <div className="recovery-actions">
          <button type="button" disabled={working} onClick={() => void retry()}>
            {working
              ? t('desktop:setup.tryingAgain')
              : failure.needsServerConnection
                ? t('desktop:setup.reconnectServer')
                : t('desktop:setup.tryAgain')}
          </button>
          {!failure.needsServerConnection && (
            <button
              type="button"
              disabled={working}
              onClick={() => {
                setReportError('');
                void desktop
                  .openStartupFeedback()
                  .catch((cause) =>
                    setReportError(
                      cause instanceof Error ? cause.message : t('desktop:setup.reportOpenFailed'),
                    ),
                  );
              }}
            >
              {t('desktop:setup.reportBug')}
            </button>
          )}
          <button
            type="button"
            disabled={working}
            onClick={() => void run(() => desktop.showStartupLog())}
          >
            {t('desktop:setup.showLog')}
          </button>
          {runtime?.needsWsl && (
            <button
              type="button"
              disabled={working}
              onClick={() => void run(() => desktop.installWsl())}
            >
              {t('desktop:setup.installWsl')}
            </button>
          )}
          {runtime?.needsStorage && (
            <button
              type="button"
              disabled={working}
              onClick={() => void run(() => desktop.chooseComputerDirectory())}
            >
              {t('desktop:setup.chooseFolder')}
            </button>
          )}
          {runtime?.needsComputerReset && (
            <button
              type="button"
              disabled={working}
              onClick={() => void run(() => desktop.resetComputer())}
            >
              {runtime.dataInComputer
                ? 'Start fresh and keep the old data…'
                : t('desktop:setup.resetComputer')}
            </button>
          )}
          {runtime?.needsRuntimeArchive && (
            <button
              type="button"
              disabled={working}
              onClick={() =>
                void run(async () => {
                  const result = await desktop.importRuntime();
                  return result?.runtime?.phase === 'ready' ? desktop.prepare() : result;
                })
              }
            >
              {t('desktop:setup.chooseRuntime')}
            </button>
          )}
        </div>
      )}
      {reportError && (
        <p className="ob-native-error" role="alert">
          {reportError}
        </p>
      )}
    </Progress>
  );
}

function Setup({ state, launcher }: { state: StartupState; launcher: Launcher }) {
  useEffect(() => launcher.ready(), [launcher]);
  const page =
    parameters.get('server') === 'true' ? (
      <ConnectionSetup />
    ) : parameters.get('onboarding') === 'true' ? (
      <OnboardingSetup />
    ) : (
      <Startup state={state} launcher={launcher} />
    );
  return (
    <>
      {page}
      {state.feedbackOpen && desktop && (
        <StartupFeedback
          desktop={desktop}
          onClose={() => launcher.update({ feedbackOpen: false })}
        />
      )}
    </>
  );
}

export function mount(launcher: Launcher) {
  const root = createRoot(document.getElementById('root')!);
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    void i18nReady.then(() => {
      scheduled = false;
      root.render(<Setup state={launcher.read()} launcher={launcher} />);
    });
  };
}
