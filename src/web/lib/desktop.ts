import { desktopKind } from './desktop-bridge';
import type {
  DesktopSettingsChange,
  DesktopUpdateStatus,
  DesktopWindow,
  LocalRuntime,
  LocalSetup,
} from './desktop-bridge';

export * from './desktop-bridge';

type ClientPlatform =
  | { kind: 'browser' }
  | { kind: 'desktop-remote' }
  | { kind: 'desktop-local'; runtime: LocalRuntime };

export function clientPlatform(): ClientPlatform {
  const kind = desktopKind();
  if (kind !== 'desktop-local') return { kind };
  const bridge = (window as DesktopWindow).nodDesktop!;
  if (bridge.protocolVersion !== undefined) return { kind, runtime: bridge.localRuntime! };
  return {
    kind,
    runtime: {
      prepare: (options) => {
        if (!bridge.prepare) throw new Error('Restart Nod to try setting up your workspace again.');
        return bridge.prepare(options);
      },
      installWsl: bridge.installWsl,
      importRuntime: bridge.importRuntime,
      chooseComputerDirectory: bridge.chooseComputerDirectory,
      resetComputer: bridge.resetComputer,
      setup: async () => ({
        preferenceStep: (await bridge.getSettings()).onboardingPreferenceStep ?? 'launchAtLogin',
      }),
      completePreferences: async () => {
        const saved = await bridge.saveSettings({
          launchAtLogin: true,
          onboardingPreferenceStep: 'complete',
        });
        if (saved.onboardingPreferenceStep !== 'complete')
          throw new Error('Nod could not finish device setup. Try again.');
        return { preferenceStep: 'complete', launchAtLogin: saved.launchAtLogin };
      },
      reconcileSetup: async () => {
        await bridge.saveSettings({ onboardingCompleted: true });
      },
    },
  };
}

function localRuntime() {
  const platform = clientPlatform();
  if (platform.kind !== 'desktop-local') throw new Error('Local setup is unavailable.');
  return platform.runtime;
}

export function desktopSetup() {
  return localRuntime().setup();
}

export function completeDesktopPreferences() {
  return localRuntime().completePreferences();
}

export function desktopZoomAvailable() {
  const bridge = (window as DesktopWindow).nodDesktop;
  return typeof bridge?.getZoomFactor === 'function' && typeof bridge.setZoomFactor === 'function';
}

function settingsBridge() {
  const bridge = (window as DesktopWindow).nodDesktop;
  if (!bridge) throw new Error('Desktop settings are unavailable.');
  return bridge;
}

export function getDesktopSettings() {
  const bridge = settingsBridge();
  return bridge.protocolVersion === 1 ? bridge.getPreferences() : bridge.getSettings();
}

export function saveDesktopSettings(change: DesktopSettingsChange) {
  const bridge = settingsBridge();
  return bridge.savePreferences ? bridge.savePreferences(change) : bridge.saveSettings(change);
}

export function getDesktopZoomFactor() {
  const bridge = settingsBridge();
  return bridge.getZoomFactor?.() ?? Promise.reject(new Error('Desktop zoom is unavailable.'));
}

export function setDesktopZoomFactor(factor: number) {
  const bridge = settingsBridge();
  return (
    bridge.setZoomFactor?.(factor) ?? Promise.reject(new Error('Desktop zoom is unavailable.'))
  );
}

export function removeDesktopData() {
  return settingsBridge().removeAllData();
}

export function desktopLinksAvailable() {
  return typeof (window as DesktopWindow).nodDesktop?.openExternal === 'function';
}

export async function openConnection(url: string) {
  if (desktopLinksAvailable()) await (window as DesktopWindow).nodDesktop!.openExternal(url);
  else window.location.assign(url);
}

export function desktopFeedbackContext() {
  return (window as DesktopWindow).nodDesktop?.getFeedbackContext?.();
}

export function desktopFeedbackScreenshot() {
  return (window as DesktopWindow).nodDesktop?.captureFeedbackScreenshot?.();
}

export function desktopFeedbackScreenshotAvailable() {
  return typeof (window as DesktopWindow).nodDesktop?.captureFeedbackScreenshot === 'function';
}

export function desktopUpdateStatus() {
  return (window as DesktopWindow).nodDesktop?.updateStatus?.();
}

export function subscribeDesktopUpdateStatus(listener: (status: DesktopUpdateStatus) => void) {
  return (window as DesktopWindow).nodDesktop?.onUpdateStatus?.(listener) ?? (() => {});
}

export function dismissDesktopUpdate(version: string | number) {
  const dismiss = (window as DesktopWindow).nodDesktop?.dismissUpdate;
  if (!dismiss) return Promise.reject(new Error('Desktop updates are unavailable.'));
  return dismiss(version);
}

export function retryDesktopUpdate(id: number) {
  const retry = (window as DesktopWindow).nodDesktop?.retryUpdate;
  if (!retry) return Promise.reject(new Error('Desktop updates are unavailable.'));
  return retry(id);
}

export function downloadDesktopUpdate() {
  const download = (window as DesktopWindow).nodDesktop?.downloadUpdate;
  if (!download) return Promise.reject(new Error('Desktop updates are unavailable.'));
  return download();
}

export function restartDesktopUpdate() {
  const restart = (window as DesktopWindow).nodDesktop?.restartUpdate;
  if (!restart) return Promise.reject(new Error('Desktop updates are unavailable.'));
  return restart();
}

export function retryDesktopComputer() {
  return localRuntime().prepare({ retry: true });
}

const runtimeActions = {
  installWsl: 'install WSL',
  importRuntime: 'choose a Runtime pack',
  chooseComputerDirectory: 'choose a folder for the private computer',
  resetComputer: 'reset the private computer',
};

function runtimeAction(name: keyof typeof runtimeActions) {
  const action = localRuntime()[name];
  if (!action) return Promise.reject(new Error(`Update Nod to ${runtimeActions[name]} from here.`));
  return action();
}

export const installDesktopWsl = () => runtimeAction('installWsl');
export const importDesktopRuntime = () => runtimeAction('importRuntime');
export const chooseDesktopComputerFolder = () => runtimeAction('chooseComputerDirectory');
export const resetDesktopComputer = () => runtimeAction('resetComputer');

export function desktopFilesAvailable() {
  return (
    typeof (window as DesktopWindow & { nodDesktop?: { fileAction?: unknown } }).nodDesktop
      ?.fileAction === 'function'
  );
}

export function desktopFileAction(
  id: string,
  action: 'prepare' | 'drag' | 'save' | 'open' | 'show',
) {
  const bridge = (
    window as unknown as { nodDesktop?: { fileAction(id: string, action: string): Promise<void> } }
  ).nodDesktop;
  if (!bridge?.fileAction)
    return Promise.reject(new Error('This file action needs the desktop app.'));
  return bridge.fileAction(id, action);
}

export function nativeFileMenu(id: string, image: boolean): Promise<string | null> {
  return (
    window as unknown as {
      nodDesktop: { fileMenu(id: string, image: boolean): Promise<string | null> };
    }
  ).nodDesktop.fileMenu(id, image);
}
