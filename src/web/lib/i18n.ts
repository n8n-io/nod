import i18next from 'i18next';
import { setWebTextFormatter } from './web-text';
import { registerServerTextCatalog, setServerTextFormatter } from './server-text';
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

const storedKey = 'nod.language';

function storedLanguage(): string | null {
  try {
    return localStorage.getItem(storedKey);
  } catch {
    return null;
  }
}

function storeLanguage(code: LanguageCode | null) {
  try {
    if (code) localStorage.setItem(storedKey, code);
    else localStorage.removeItem(storedKey);
  } catch {}
}

function browserLanguages(): string[] {
  if (typeof window === 'undefined') return [];
  const nav = window.navigator;
  if (!nav) return [];
  return [...(nav.languages ?? []), ...(nav.language ? [nav.language] : [])];
}

function initialLanguage(): LanguageCode {
  const stored = canonicalLanguage(storedLanguage());
  if (stored) return stored;
  return resolveLanguage(browserLanguages()) ?? fallbackLanguage;
}

let selectedLanguage = initialLanguage();

export function currentLanguage(): LanguageCode {
  return selectedLanguage;
}

export function currentDirection() {
  return languageDir(currentLanguage());
}

export function detectSystemLanguage(): LanguageCode | null {
  return resolveLanguage(browserLanguages());
}

export function languageName(code: string): string {
  return isLanguageCode(code) ? languages[code].name : code;
}

function applyDocumentLanguage() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = currentLanguage();
  document.documentElement.dir = currentDirection();
}

const instance = i18next.use(ICU).use(initReactI18next);
const namespaces = Object.keys(englishTranslations);
const loadedLanguages = new Set<LanguageCode>([fallbackLanguage]);
const languageLoads = new Map<LanguageCode, Promise<void>>();
let languageRequest = 0;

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

function changeLanguage(code: LanguageCode, request: number) {
  void (async () => {
    await loadLanguage(code);
    if (request === languageRequest) await instance.changeLanguage(code);
  })().catch(() => {
    if (request === languageRequest && code !== fallbackLanguage) requestLanguage(fallbackLanguage);
  });
}

function requestLanguage(target: LanguageCode) {
  const request = ++languageRequest;
  selectedLanguage = target;
  applyDocumentLanguage();
  if (loadedLanguages.has(target) && instance.resolvedLanguage === target) return;
  changeLanguage(target, request);
}

void instance
  .init({
    resources: { [fallbackLanguage]: englishTranslations },
    lng: selectedLanguage,
    fallbackLng: fallbackLanguage,
    supportedLngs: Object.keys(languages),
    nonExplicitSupportedLngs: true,
    defaultNS: 'common',
    ns: namespaces,
    interpolation: { escapeValue: false },
    i18nFormat: { requiresOtherClause: true },
  })
  .then(() => requestLanguage(selectedLanguage));

instance.on('languageChanged', (code) => {
  const active = canonicalLanguage(code);
  if (active) selectedLanguage = active;
  applyDocumentLanguage();
});
applyDocumentLanguage();

if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key !== storedKey) return;
    const stored = event.newValue;
    const code = canonicalLanguage(stored);
    if (stored === null) requestLanguage(resolveLanguage(browserLanguages()) ?? fallbackLanguage);
    else if (code) requestLanguage(code);
  });

export function setUiLanguage(code: LanguageCode | null) {
  storeLanguage(code);
  requestLanguage(code ?? resolveLanguage(browserLanguages()) ?? fallbackLanguage);
}

export function syncUiLanguage(preference: string | null | undefined) {
  if (preference === undefined) return;
  const code = canonicalLanguage(preference);
  storeLanguage(code);
  requestLanguage(code ?? resolveLanguage(browserLanguages()) ?? fallbackLanguage);
}

const translate = (key: string, params?: Record<string, unknown>) =>
  params ? instance.t(key, params) : instance.t(key);
setWebTextFormatter(translate);
setServerTextFormatter(translate);
registerServerTextCatalog(englishTranslations);

export default instance;
