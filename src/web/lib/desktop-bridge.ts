import type { StartupStage } from '../../shared/desktop-startup';

export type ChatReadCursor = { createdAt: string; messageIds: string[] };

export type DesktopPreferences = {
  theme: 'system' | 'light' | 'dark';
  resolvedTheme: 'light' | 'dark';
  notifications: boolean;
  notificationSound: boolean;
  launchAtLogin: boolean;
  keepAwake: boolean;
};

export type DesktopSettings = DesktopPreferences;

export type LocalSetup = { preferenceStep: 'launchAtLogin' | 'complete'; launchAtLogin?: boolean };

export type LocalRuntime = {
  prepare(options?: { retry: boolean }): Promise<DesktopStatus>;
  installWsl?(): Promise<DesktopStatus>;
  importRuntime?(): Promise<DesktopStatus>;
  chooseComputerDirectory?(): Promise<DesktopStatus>;
  resetComputer?(): Promise<DesktopStatus>;
  setup(): Promise<LocalSetup>;
  completePreferences(): Promise<LocalSetup>;
  reconcileSetup(): Promise<void>;
};

export type DesktopStatus = {
  phase?: string;
  stage?: StartupStage;
  message?: string;
  error?: string;
  progress?: number;
  secondsLeft?: number;
  runtime?: {
    phase?: string;
    stage?: StartupStage;
    message?: string;
    error?: string;
    progress?: number;
    secondsLeft?: number;
    needsWsl?: boolean;
    needsStorage?: boolean;
    needsComputerReset?: boolean;
    needsRuntimeArchive?: boolean;
  };
};

export type DesktopUpdateStatus = {
  phase: 'idle' | 'checking' | 'preparing' | 'downloading' | 'ready';
  checking: boolean;
  progress?: number;
  readyVersion?: string;
  readyHighlights?: string;
  dismissedVersion?: string;
  failure?: {
    id: number;
    phase: 'checking' | 'preparing' | 'downloading' | 'restart';
    message: string;
    dismissed?: boolean;
  };
};

export type DesktopSettingsChange = Partial<
  Pick<
    DesktopPreferences,
    'theme' | 'notifications' | 'notificationSound' | 'launchAtLogin' | 'keepAwake'
  >
>;

type DesktopSettingsSection = 'general' | 'models' | 'preferences';

type DesktopFeedbackContext = {
  appVersion: string;
  appRelease: string | null;
  appModified: boolean | null;
  development: boolean;
  source: 'desktop';
  platform: string | null;
};

type DesktopAppOpening = {
  openedAt: number;
  uuid: string;
  entry: 'native_setup' | 'app_ui';
  serverConnectionTelemetryAvailable?: true;
  loginItem?: 'registered' | 'not_registered' | 'unknown';
  sinceBoot?: 'under_5m' | 'under_1h' | 'over_1h';
};

export type DesktopWindow = Window & {
  nodDesktop?: {
    protocolVersion?: number;
    mode?: 'local' | 'remote';
    localRuntime?: LocalRuntime & {
      status(): Promise<DesktopStatus>;
      subscribeStatus(listener: (status: DesktopStatus) => void): () => void;
    };
    remote?: boolean;
    ready?(): Promise<void>;
    getSettings(): Promise<
      DesktopSettings & { onboardingPreferenceStep?: LocalSetup['preferenceStep'] }
    >;
    status?(): Promise<DesktopStatus>;
    onStatus?(listener: (status: DesktopStatus) => void): () => void;
    updateStatus?(): Promise<DesktopUpdateStatus>;
    onUpdateStatus?(listener: (status: DesktopUpdateStatus) => void): () => void;
    dismissUpdate?(version: string | number): Promise<void>;
    retryUpdate?(id: number): Promise<void>;
    downloadUpdate?(): Promise<boolean>;
    restartUpdate?(): Promise<void>;
    prepare?(options?: { retry: boolean }): Promise<DesktopStatus>;
    installWsl?(): Promise<DesktopStatus>;
    importRuntime?(): Promise<DesktopStatus>;
    chooseComputerDirectory?(): Promise<DesktopStatus>;
    resetComputer?(): Promise<DesktopStatus>;
    savePreferences?(input: DesktopSettingsChange): Promise<DesktopSettings>;
    saveSettings(
      input:
        | DesktopSettingsChange
        | { onboardingCompleted: true }
        | { launchAtLogin: true; onboardingPreferenceStep: 'complete' },
    ): Promise<DesktopSettings & { onboardingPreferenceStep?: LocalSetup['preferenceStep'] }>;
    getZoomFactor?(): Promise<number>;
    setZoomFactor?(factor: number): Promise<number>;
    removeAllData(): Promise<void>;
    onOpenSettings(listener: (section: DesktopSettingsSection) => void): () => void;
    onNavigate?(listener: (path: string) => void): () => void;
    openExternal(url: string): Promise<void>;
    getPreferences(): Promise<DesktopPreferences>;
    takeAppOpening?(
      consented: boolean,
      distinctId: string | null,
    ): Promise<DesktopAppOpening | null>;
    getFeedbackContext?(): Promise<DesktopFeedbackContext>;
    captureFeedbackScreenshot?(): Promise<Uint8Array | null>;
    onFeedbackRequested?(listener: () => void): () => void;
    setTheme(theme: DesktopPreferences['theme']): Promise<DesktopPreferences>;
    onPreferences(listener: (preferences: DesktopPreferences) => void): () => void;
    onFocusMessage?(
      listener: (target: { threadId: string; messageId: string; botId?: string } | null) => void,
    ): () => void;
    getChatReadCursor?(ownerId: string, threadId: string): Promise<ChatReadCursor | null>;
    setChatReadCursor?(ownerId: string, threadId: string, cursor: ChatReadCursor): Promise<void>;
  };
};

export function desktopKind() {
  const bridge = (window as DesktopWindow).nodDesktop;
  if (!bridge) return 'browser';
  if (bridge.protocolVersion !== undefined) {
    if (bridge.protocolVersion !== 1 || !['local', 'remote'].includes(bridge.mode ?? ''))
      throw new Error('This desktop connection is not supported. Update Nod, then try again.');
    if (bridge.mode === 'remote') return 'desktop-remote';
    if (!bridge.localRuntime)
      throw new Error('Local setup is unavailable. Update Nod, then try again.');
    return 'desktop-local';
  }
  if (typeof bridge.getSettings !== 'function') return 'browser';
  return bridge.remote ? 'desktop-remote' : 'desktop-local';
}

export function desktopRuntimeAvailable() {
  return desktopKind() === 'desktop-local';
}

export function desktopStatus() {
  if (!desktopRuntimeAvailable()) return;
  const bridge = (window as DesktopWindow).nodDesktop!;
  return bridge.protocolVersion === undefined ? bridge.status?.() : bridge.localRuntime!.status();
}

export function subscribeDesktopStatus(listener: (status: DesktopStatus) => void) {
  const none = () => {};
  if (!desktopRuntimeAvailable()) return none;
  const bridge = (window as DesktopWindow).nodDesktop!;
  return bridge.protocolVersion === undefined
    ? (bridge.onStatus?.(listener) ?? none)
    : bridge.localRuntime!.subscribeStatus(listener);
}

export function desktopRendererReady() {
  void (window as DesktopWindow).nodDesktop?.ready?.();
}

export function desktopSettingsAvailable() {
  return typeof (window as DesktopWindow).nodDesktop?.getSettings === 'function';
}

export function subscribeDesktopNavigation(listener: (path: string) => void) {
  return (window as DesktopWindow).nodDesktop?.onNavigate?.(listener);
}

export function subscribeDesktopSettings(listener: (section: DesktopSettingsSection) => void) {
  const receive = (event: Event) => {
    const section = (event as CustomEvent<unknown>).detail;
    if (section === 'general' || section === 'models' || section === 'preferences')
      listener(section);
  };
  window.addEventListener('nod:open-settings', receive);
  const unsubscribe = (window as DesktopWindow).nodDesktop?.onOpenSettings(listener);
  return () => {
    window.removeEventListener('nod:open-settings', receive);
    unsubscribe?.();
  };
}

export function desktopPreferences() {
  return (window as DesktopWindow).nodDesktop?.getPreferences();
}

export function setDesktopTheme(theme: DesktopPreferences['theme']) {
  return (window as DesktopWindow).nodDesktop?.setTheme(theme);
}

export function subscribeDesktopPreferences(listener: (preferences: DesktopPreferences) => void) {
  return (window as DesktopWindow).nodDesktop?.onPreferences(listener) ?? (() => {});
}

export function desktopChatReadCursor(ownerId: string, threadId: string) {
  return (window as DesktopWindow).nodDesktop?.getChatReadCursor?.(ownerId, threadId);
}

export function subscribeDesktopFocusMessage(
  listener: (target: { threadId: string; messageId: string; botId?: string } | null) => void,
) {
  return (window as DesktopWindow).nodDesktop?.onFocusMessage?.(listener) ?? (() => {});
}

export function saveDesktopChatReadCursor(
  ownerId: string,
  threadId: string,
  cursor: ChatReadCursor,
) {
  return (window as DesktopWindow).nodDesktop?.setChatReadCursor?.(ownerId, threadId, cursor);
}

export function desktopAppOpeningAvailable() {
  return typeof (window as DesktopWindow).nodDesktop?.takeAppOpening === 'function';
}

export function takeDesktopAppOpening(consented: boolean, distinctId: string | null) {
  return (window as DesktopWindow).nodDesktop?.takeAppOpening?.(consented, distinctId);
}

export function onFeedbackRequested(listener: () => void) {
  return (window as DesktopWindow).nodDesktop?.onFeedbackRequested?.(listener) ?? (() => {});
}
