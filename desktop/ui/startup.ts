import { setStartupLanguage, startupText } from './startup-text';
import { canonicalLanguage } from '../../src/shared/locales/canonical.mjs';
import { resolveLanguage } from '../../src/shared/locales';

let startupServerText = (message: unknown) => String(message ?? '');
export function setStartupServerText(next: (message: unknown) => string) {
  startupServerText = next;
}
import type { StartupStage } from '../../src/shared/desktop-startup';
import type { StartupFeedbackDesktop } from './feedback';

type RuntimeStatus = {
  phase?: string;
  stage?: StartupStage;
  message?: string;
  error?: string;
  details?: string;
  progress?: number;
  secondsLeft?: number;
};

export type Status = RuntimeStatus & {
  remote?: boolean;
  engineReady?: boolean;
  windowError?: string;
  unlockingKeys?: boolean;
  platform?: string;
  needsServerConnection?: boolean;
  runtime?: RuntimeStatus & {
    needsWsl?: boolean;
    needsStorage?: boolean;
    needsComputerReset?: boolean;
    dataInComputer?: boolean;
    needsRuntimeArchive?: boolean;
  };
};

type Preferences = {
  theme: 'system' | 'light' | 'dark';
  resolvedTheme?: 'light' | 'dark';
  language?: string | null;
};

export type WelcomeChoice = { usageData: boolean; continued: boolean };

type Desktop = StartupFeedbackDesktop & {
  ready?(): Promise<void>;
  getSettings(): Promise<{ welcome?: WelcomeChoice }>;
  saveSettings(change: { welcome: WelcomeChoice }): Promise<{ welcome?: WelcomeChoice }>;
  status(): Promise<Status>;
  getPreferences(): Promise<Preferences>;
  getConnection(): Promise<{ url: string }>;
  saveConnection(connection: { url: string; token: string } | null): Promise<void>;
  openConnectionSettings(): Promise<void>;
  closeConnectionSettings(): Promise<void>;
  continueOnboarding(): Promise<void>;
  prepare(options?: { retry: boolean }): Promise<Status>;
  warmup?(): Promise<void>;
  installWsl(): Promise<Status>;
  chooseComputerDirectory(): Promise<Status>;
  resetComputer(): Promise<Status>;
  showStartupLog(): Promise<void>;
  importRuntime(): Promise<Status | undefined>;
  onStatus(listener: (status: Status) => void): (() => void) | undefined;
  onPreferences(listener: (preferences: Preferences) => void): (() => void) | undefined;
};

export function desktopBridge() {
  return (window as Window & { nodDesktop?: Desktop }).nodDesktop;
}
export const parameters = new URLSearchParams(location.search);
export const firstSetup = parameters.get('firstSetup') === 'true';
export function applyPreferences(value: Preferences) {
  const systemLanguages =
    typeof navigator === 'undefined'
      ? []
      : [...(navigator.languages ?? []), ...(navigator.language ? [navigator.language] : [])];
  const language = canonicalLanguage(value.language) ?? resolveLanguage(systemLanguages) ?? 'en';
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'he' ? 'rtl' : 'ltr';
  document.documentElement.dataset.theme =
    value.theme === 'system'
      ? value.resolvedTheme ||
        (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : value.theme;
  return setStartupLanguage(language);
}

export interface StartupState {
  status: Status;
  settingsError: string;
  welcome?: WelcomeChoice;
  localChoiceSaved: boolean;
  feedbackOpen: boolean;
}

export interface Launcher {
  progressView: typeof progressView;
  read(): StartupState;
  update(change: Partial<StartupState>): void;
  ready(): void;
}

export function progressView({ status, settingsError }: StartupState, working = false) {
  const runtime = status.runtime;
  const failure: Status | undefined = settingsError
    ? { phase: 'error', error: settingsError }
    : status.windowError
      ? { phase: 'error', error: status.windowError }
      : status.phase === 'error' || status.error
        ? status
        : runtime?.phase === 'error'
          ? runtime
          : undefined;
  const active =
    runtime && runtime.phase !== 'ready' && !['starting', 'ready'].includes(status.phase || '')
      ? runtime
      : status;
  const unlocking = status.unlockingKeys && !failure;
  const error =
    !working && failure
      ? failure.error
        ? startupServerText(failure.error)
        : failure.message
          ? startupServerText(failure.message)
          : startupText('desktop:startup.couldNotStart')
      : undefined;
  const progress =
    !failure &&
    !unlocking &&
    Number.isFinite(active.progress) &&
    active.progress! >= 0 &&
    active.progress! <= 1
      ? active.progress
      : undefined;
  const updating = status.phase === 'updating';
  const title = updating
    ? startupText('desktop:startup.updating')
    : error
      ? startupText('desktop:startup.needsAnotherTry')
      : status.remote
        ? startupText('desktop:startup.connectingServer')
        : active.message
          ? startupServerText(active.message)
          : startupText(`desktop:startup.${active.stage ?? 'computer'}`);
  const description = updating
    ? startupText('common:app.updatingNote')
    : unlocking
      ? status.platform === 'darwin'
        ? startupText('desktop:startup.keychain')
        : startupText('desktop:startup.secureStorage')
      : error
        ? startupText('desktop:startup.progressSaved')
        : undefined;
  return {
    failure,
    updating,
    content: {
      local: !status.remote,
      title,
      description,
      error: updating ? undefined : error,
      details: !updating && error ? failure?.details : undefined,
      progress: updating ? undefined : progress,
      secondsLeft: updating || progress === undefined ? undefined : active.secondsLeft,
    },
  };
}
