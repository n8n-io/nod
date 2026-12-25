import { useEffect, useRef, useState } from 'react';
import { IcuTrans, useTranslation } from 'react-i18next';
import { syncUiLanguage } from '../../src/web/lib/i18n';
import { serverText } from '../../src/web/lib/server-text';
import { setStartupServerText } from './startup';
import { createRoot } from 'react-dom/client';
import { Progress } from './progress';
import { PasswordInput } from '../../src/web/ui/password-input';
import { Welcome, WelcomeNote } from '../../src/web/pages/onboarding/steps/welcome';
import { OnboardingFrame } from '../../src/web/pages/onboarding/frame';
import { StartupFeedback } from './feedback';
import {
  applyPreferences,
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
import '../../src/web/ui/controls.css';
import '../../src/web/ui/dialog.css';
import '../../src/web/components/data-sharing.css';
import '../../src/web/pages/onboarding/onboarding.css';
import '../../src/web/pages/onboarding/steps/welcome.css';
import './styles.css';

const desktop = desktopBridge();
setStartupServerText(serverText);
function applyDesktopPreferences(value: Parameters<typeof applyPreferences>[0]) {
  applyPreferences(value);
  syncUiLanguage(value.language);
}
const selfHostGuide = 'https://nod.n8n.io/docs/deploy/self-host/';
const cloudGuide = 'https://nod.n8n.io/docs/deploy/cloud-vm/';
function OnboardingSetup() {
  const { t } = useTranslation('desktop');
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
    const unsubscribe = desktop.onPreferences(applyPreferences);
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
      setError(cause instanceof Error ? cause.message : t('setup.openFailed'));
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
              {t('setup.backToNod')}
            </button>
            <button
              className="server-entry"
              type="button"
              disabled={busy || !desktop}
              onClick={() => void run(() => desktop!.openConnectionSettings())}
            >
              {parameters.get('remote') === 'true'
                ? t('setup.changeServer')
                : t('setup.connectServer')}
            </button>
          </div>
        }
      >
        <div className="ob-screen" inert={busy || !desktop} aria-busy={busy}>
          <Welcome
            arrived="forward"
            local={parameters.get('remote') !== 'true'}
            actionLabel={t('setup.continue')}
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
  const { t } = useTranslation('desktop');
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
        if (active) setError(t('setup.connectionLoadFailed'));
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
      setError(cause instanceof Error ? cause.message : t('setup.connectionSaveFailed'));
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
          <h1>{t('setup.title')}</h1>
          <p>{t('setup.description')}</p>
          <ul className="server-modes">
            <li>
              <strong>{t('setup.onComputer')}</strong>
              <span>{t('setup.onComputerBody')}</span>
            </li>
            <li>
              <strong>{t('setup.onServer')}</strong>
              <span>{t('setup.onServerBody')}</span>
            </li>
          </ul>
          <label htmlFor="server-address">{t('setup.serverAddress')}</label>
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
              i18nKey="setup.serverAddressHelp"
              t={t}
              defaultTranslation="Use the server’s HTTPS address. Through an SSH tunnel, use <0>http://localhost:&lt;port&gt;</0> with the tunnel’s local port, 4310 by default."
              content={[{ type: 'code' }]}
            />
          </p>
          <label htmlFor="server-token">{t('setup.authenticationToken')}</label>
          <PasswordInput
            id="server-token"
            revealLabel={t('setup.authenticationTokenLower')}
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
            {t('setup.tokenHelp')}
          </p>
          {error && (
            <p className="server-error" role="alert">
              {error}
            </p>
          )}
          <button className="server-connect" type="submit" disabled={busy || loading}>
            {busy ? t('setup.connecting') : t('setup.connectRestart')}
          </button>
          <p className="server-help">
            {connected ? t('setup.connectedLocal') : t('setup.localUnchanged')}
          </p>
          <p className="server-help">
            <IcuTrans
              i18nKey="setup.serverLinks"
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
              {t('setup.back')}
            </button>
            {connected && (
              <button type="button" disabled={busy || loading} onClick={() => void connect(true)}>
                {t('setup.useComputer')}
              </button>
            )}
          </div>
        </form>
      </main>
    </>
  );
}

function Startup({ state, launcher }: { state: StartupState; launcher: Launcher }) {
  const { t } = useTranslation('desktop');
  const { status, settingsError, welcome } = state;
  const runtime = status.runtime;
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [reportError, setReportError] = useState('');
  const [welcomeStep, setWelcomeStep] = useState<'welcome' | 'waiting'>('welcome');
  const [handingOff, setHandingOff] = useState(false);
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
          error: cause instanceof Error ? cause.message : t('startup.couldNotStart'),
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
    if (choice.continued) setHandingOff(true);
    try {
      const saved = await desktop.saveSettings({ welcome: choice });
      launcher.update({ welcome: saved.welcome ?? choice, localChoiceSaved: true });
      if (choice.continued) await desktop.prepare();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : t('setup.choiceSaveFailed');
      setHandingOff(false);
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
  if (
    firstSetup &&
    welcome &&
    welcomeStep !== 'waiting' &&
    (!welcome.continued ||
      (handingOff &&
        status.engineReady &&
        status.phase !== 'error' &&
        status.runtime?.phase !== 'error' &&
        !status.windowError))
  )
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
                {t('setup.connectServer')}
              </button>
              <WelcomeNote />
            </>
          }
        >
          <div className="ob-screen" inert={busy && !handingOff} aria-busy={busy || handingOff}>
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
              ? t('setup.tryingAgain')
              : failure.needsServerConnection
                ? t('setup.reconnectServer')
                : t('setup.tryAgain')}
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
                      cause instanceof Error ? cause.message : t('setup.reportOpenFailed'),
                    ),
                  );
              }}
            >
              {t('setup.reportBug')}
            </button>
          )}
          <button
            type="button"
            disabled={working}
            onClick={() => void run(() => desktop.showStartupLog())}
          >
            {t('setup.showLog')}
          </button>
          {(failure.needsWsl || runtime?.needsWsl) && (
            <button
              type="button"
              disabled={working}
              onClick={() => void run(() => desktop.installWsl())}
            >
              {t('setup.installWsl')}
            </button>
          )}
          {(failure.needsStorage || runtime?.needsStorage) && (
            <button
              type="button"
              disabled={working}
              onClick={() => void run(() => desktop.chooseComputerDirectory())}
            >
              {t('setup.chooseFolder')}
            </button>
          )}
          {runtime?.needsComputerReset && (
            <button
              type="button"
              disabled={working}
              onClick={() => void run(() => desktop.resetComputer())}
            >
              {t('setup.resetComputer')}
            </button>
          )}
          {(failure.needsRuntimeArchive || runtime?.needsRuntimeArchive) && (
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
              {t('setup.chooseRuntime')}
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
  return () => root.render(<Setup state={launcher.read()} launcher={launcher} />);
}
