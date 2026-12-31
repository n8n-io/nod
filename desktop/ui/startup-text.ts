import { canonicalLanguage } from '../../src/shared/locales/canonical.mjs';

type Catalog = Record<string, unknown>;
type Resources = Record<string, Catalog>;

const fallback = {
  desktop: {
    startup: {
      computer: 'Starting your private computer…',
      storage: 'Preparing your database…',
      workspace: 'Preparing your workspace…',
      browser: 'Preparing your browser…',
      ready: 'Getting ready…',
      openToFinish: 'Open Nod to finish setup.',
      loadControlsFailed:
        'Nod could not load the setup controls. Close and reopen Nod to try again.',
      couldNotStart: 'Nod could not start. Try again.',
      settingsLoadFailed: 'Your saved settings could not be opened. Try again.',
      updating: 'Updating Nod…',
      needsAnotherTry: 'Nod needs another try',
      connectingServer: 'Connecting to your server…',
      progressSaved: 'Your progress is saved.',
      keychain:
        'Nod uses your Mac’s Keychain to protect your saved connections. Allow access if macOS asks.',
      secureStorage: 'Nod uses your system’s secure storage to protect your saved connections.',
      installingComputer: 'Installing your private computer…',
      reopenFailed:
        'Nod could not reopen its private computer, so it is setting up a new one. The old disk was kept. {error}',
    },
  },
  common: { app: { updatingNote: 'Nod reopens when it’s done.' } },
} satisfies Resources;
const cache = new Map<string, Promise<Resources>>();
const listeners = new Set<() => void>();
let current = 'en';
let english: Resources | undefined;
let selected: Resources | undefined;

async function load(code: string): Promise<Resources> {
  const existing = cache.get(code);
  if (existing) return existing;
  const loading = (async () => {
    const entries = await Promise.all(
      ['desktop', 'common'].map(async (namespace) => {
        const response = await fetch(`./locales/${code}/${namespace}.json`);
        if (!response.ok) throw new Error(`Could not load ${code}/${namespace}`);
        return [namespace, (await response.json()) as Catalog] as const;
      }),
    );
    return Object.fromEntries(entries);
  })();
  cache.set(code, loading);
  try {
    return await loading;
  } catch (error) {
    cache.delete(code);
    throw error;
  }
}

function value(resources: Resources | undefined, namespace: string, path: string) {
  let currentValue: unknown = resources?.[namespace];
  for (const part of path.split('.')) {
    if (!currentValue || typeof currentValue !== 'object') return undefined;
    currentValue = (currentValue as Catalog)[part];
  }
  return typeof currentValue === 'string' ? currentValue : undefined;
}

function notify() {
  for (const listener of listeners) listener();
}

export async function initStartupText() {
  try {
    english = await load('en');
    collectStartupMessages(english.desktop, 'desktop');
    collectStartupMessages(english.common, 'common');
  } catch {}
  notify();
}

export async function setStartupLanguage(language: string | null | undefined) {
  current = canonicalLanguage(language) ?? 'en';
  try {
    const [fallbackResources, selectedResources] = await Promise.all([load('en'), load(current)]);
    english = fallbackResources;
    collectStartupMessages(english.desktop, 'desktop');
    collectStartupMessages(english.common, 'common');
    selected = selectedResources;
  } catch {
    current = 'en';
    selected = undefined;
  }
  notify();
}

export function startupText(key: string, params?: Record<string, unknown>): string {
  const [namespace, path] = key.split(/:(.*)/s);
  const message =
    value(selected, namespace, path) ??
    value(english, namespace, path) ??
    value(fallback, namespace, path) ??
    key;
  return message.replace(/\{([A-Za-z_][\w]*)\}/g, (match, name) =>
    params && Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

export function onStartupTextChange(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const startupMessageKeys = new Map<string, string>();
function collectStartupMessages(value: unknown, namespace: string, prefix = '') {
  if (typeof value === 'string') {
    startupMessageKeys.set(value, `${namespace}:${prefix}`);
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value))
    collectStartupMessages(child, namespace, prefix ? `${prefix}.${key}` : key);
}
collectStartupMessages(fallback.desktop, 'desktop');
collectStartupMessages(fallback.common, 'common');

function startupErrorParams(template: string, message: unknown) {
  if (typeof message !== 'string') return undefined;
  const [before = '', after = ''] = template.split('{error}');
  if (!message.startsWith(before) || !message.endsWith(after)) return undefined;
  return { error: message.slice(before.length, message.length - after.length) };
}

export function startupServerText(message: unknown): string {
  if (typeof message !== 'string') return String(message ?? '');
  const key = startupMessageKeys.get(message);
  if (key) return startupText(key);
  const reopen = startupErrorParams(fallback.desktop.startup.reopenFailed, message);
  return reopen ? startupText('desktop:startup.reopenFailed', reopen) : message;
}
