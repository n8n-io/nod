import i18next from 'i18next';
import ICU from 'i18next-icu';
import { initReactI18next } from 'react-i18next';
import {
  canonicalLanguage,
  fallbackLanguage,
  isLanguageCode,
  languageDir,
  languages,
  resolveLanguage,
  type LanguageCode,
} from '../../shared/locales';
import { englishTranslations, loadTranslations } from '../../shared/locales/catalogs';
import { registerServerTextCatalog, setServerTextFormatter } from './server-text';
import { setWebTextFormatter } from './web-text';

const storedKey = 'nod.language';

function storedLanguage(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(storedKey);
  } catch {
    return null;
  }
}

function storeLanguage(code: LanguageCode | null) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (code) localStorage.setItem(storedKey, code);
    else localStorage.removeItem(storedKey);
  } catch {}
}

function browserLanguages(): string[] {
  if (typeof window === 'undefined' || !window.navigator) return [];
  const nav = window.navigator;
  return [...(nav.languages ?? []), ...(nav.language ? [nav.language] : [])];
}

function initialLanguage(): LanguageCode {
  const stored = canonicalLanguage(storedLanguage());
  if (stored) return stored;
  return resolveLanguage(browserLanguages()) ?? fallbackLanguage;
}

let selectedLanguage = initialLanguage();
let initialized = false;
const uiLanguageListeners = new Set<(code: LanguageCode) => void>();
const loadedLanguages = new Set<LanguageCode>([fallbackLanguage]);
const languageLoads = new Map<LanguageCode, Promise<void>>();
let languageRequest = 0;
let pendingLanguage: LanguageCode | null = null;
let pendingRequest: Promise<void> | null = null;

export function currentLanguage(): LanguageCode {
  return selectedLanguage;
}

export function currentDirection() {
  return languageDir(selectedLanguage);
}

export function onUiLanguageChange(listener: (code: LanguageCode) => void) {
  uiLanguageListeners.add(listener);
  return () => uiLanguageListeners.delete(listener);
}

export function detectSystemLanguage(): LanguageCode | null {
  return resolveLanguage(browserLanguages());
}

export function languageName(code: string): string {
  return isLanguageCode(code) ? languages[code].name : code;
}

function applyDocumentLanguage() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = selectedLanguage;
  document.documentElement.dir = currentDirection();
}

const instance = i18next.createInstance().use(ICU).use(initReactI18next);
const namespaces = Object.keys(englishTranslations);

function loadLanguage(code: LanguageCode): Promise<void> {
  if (loadedLanguages.has(code)) return Promise.resolve();
  const existing = languageLoads.get(code);
  if (existing) return existing;
  const loading = loadTranslations(code)
    .then((resources) => {
      for (const [namespace, messages] of Object.entries(resources))
        instance.addResourceBundle(code, namespace, messages, true, true);
      loadedLanguages.add(code);
    })
    .catch((error) => {
      languageLoads.delete(code);
      throw error;
    });
  languageLoads.set(code, loading);
  return loading;
}

function requestLanguage(target: LanguageCode): Promise<void> {
  if (!initialized) return i18nReady.then(() => requestLanguage(target));
  if (pendingLanguage === target) return pendingRequest ?? Promise.resolve();
  const needsChange = pendingLanguage !== null || instance.resolvedLanguage !== target;
  if (!needsChange && selectedLanguage === target && loadedLanguages.has(target))
    return Promise.resolve();
  const request = ++languageRequest;
  pendingLanguage = target;
  selectedLanguage = target;
  applyDocumentLanguage();
  let operation: Promise<void>;
  if (!needsChange && loadedLanguages.has(target)) {
    pendingLanguage = null;
    pendingRequest = null;
    operation = Promise.resolve();
  } else {
    operation = (async () => {
      await loadLanguage(target);
      if (request === languageRequest) await instance.changeLanguage(target);
    })()
      .catch(() => {
        if (request === languageRequest && target !== fallbackLanguage)
          return requestLanguage(fallbackLanguage);
      })
      .finally(() => {
        if (request === languageRequest) {
          pendingLanguage = null;
          pendingRequest = null;
        }
      });
    pendingRequest = operation;
  }
  for (const listener of uiLanguageListeners) listener(target);
  return operation;
}

export const i18nReady = (async () => {
  await instance.init({
    resources: { [fallbackLanguage]: englishTranslations },
    lng: fallbackLanguage,
    fallbackLng: fallbackLanguage,
    supportedLngs: Object.keys(languages),
    nonExplicitSupportedLngs: true,
    defaultNS: 'common',
    ns: namespaces,
    interpolation: { escapeValue: false },
    i18nFormat: { requiresOtherClause: true },
  });
  initialized = true;
  await requestLanguage(selectedLanguage);
})().catch(async () => {
  selectedLanguage = fallbackLanguage;
  applyDocumentLanguage();
  for (const listener of uiLanguageListeners) listener(fallbackLanguage);
  initialized = true;
  try {
    await requestLanguage(fallbackLanguage);
  } catch {}
});

instance.on('languageChanged', (code) => {
  const active = canonicalLanguage(code);
  if (active) selectedLanguage = active;
  applyDocumentLanguage();
  for (const listener of uiLanguageListeners) listener(selectedLanguage);
});
applyDocumentLanguage();

if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key !== storedKey) return;
    const stored = event.newValue;
    const code = canonicalLanguage(stored);
    if (stored === null) void requestLanguage(detectSystemLanguage() ?? fallbackLanguage);
    else if (code) void requestLanguage(code);
  });

export function setUiLanguage(code: LanguageCode | null) {
  storeLanguage(code);
  return requestLanguage(code ?? detectSystemLanguage() ?? fallbackLanguage);
}

export function syncUiLanguage(preference: string | null | undefined) {
  if (preference === undefined) return;
  const code = canonicalLanguage(preference);
  storeLanguage(code);
  return requestLanguage(code ?? detectSystemLanguage() ?? fallbackLanguage);
}

const translate = (key: string, params?: Record<string, unknown>) =>
  params ? instance.t(key, params) : instance.t(key);
setWebTextFormatter(translate);
setServerTextFormatter(translate);
registerServerTextCatalog(englishTranslations);

export default instance;
