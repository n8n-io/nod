import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import i18next from 'i18next';
import ICU from 'i18next-icu';
import { canonicalLanguage } from '../../src/shared/locales/canonical.mjs';

const namespaces = ['appCatalog', 'common', 'desktop', 'nav', 'settings', 'vault'];
const instance = i18next.createInstance();
let engineRoot;
let currentLanguage = 'en';
let ready;
const fallbackRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function readCatalog(code, namespace) {
  return JSON.parse(
    readFileSync(
      join(engineRoot ?? fallbackRoot, 'src', 'shared', 'locales', code, `${namespace}.json`),
      'utf8',
    ),
  );
}

function loadLanguage(code) {
  for (const namespace of namespaces)
    instance.addResourceBundle(code, namespace, readCatalog(code, namespace), true, true);
}

export function initDesktopTexts(root) {
  engineRoot = root;
  const resources = { en: {} };
  for (const namespace of namespaces) resources.en[namespace] = readCatalog('en', namespace);
  ready = instance.use(ICU).init({
    resources,
    lng: 'en',
    fallbackLng: 'en',
    supportedLngs: [
      'bg',
      'cs',
      'da',
      'de',
      'el',
      'en',
      'es',
      'et',
      'fi',
      'fr',
      'ga',
      'he',
      'hr',
      'hu',
      'it',
      'lt',
      'lv',
      'mt',
      'nl',
      'pl',
      'pt',
      'ro',
      'sk',
      'sl',
      'sv',
    ],
    nonExplicitSupportedLngs: true,
    defaultNS: 'common',
    ns: namespaces,
    interpolation: { escapeValue: false },
    i18nFormat: { requiresOtherClause: true },
  });
  return ready;
}

export function setDesktopTextLanguage(language, systemLanguage) {
  const code = canonicalLanguage(language) ?? canonicalLanguage(systemLanguage) ?? 'en';
  if (code === currentLanguage) return Promise.resolve();
  loadLanguage(code);
  currentLanguage = code;
  return instance.changeLanguage(code);
}

function fallbackText(key, params) {
  const [namespace, path] = key.split(/:(.*)/s);
  let value = readCatalog('en', namespace);
  for (const part of path.split('.')) value = value?.[part];
  if (typeof value !== 'string') return key;
  return value.replace(/\{([A-Za-z_][\w]*)\}/g, (match, name) =>
    params && Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

export function desktopText(key, params) {
  if (!ready || !instance.isInitialized) return fallbackText(key, params);
  const translated = instance.t(key, params);
  return translated === key ? fallbackText(key, params) : translated;
}

export function desktopLanguage() {
  return currentLanguage;
}

export const desktopTextsReady = () => ready;

globalThis.nodDesktopText = desktopText;
globalThis.nodDesktopLanguage = desktopLanguage;
globalThis.nodInitDesktopTexts = initDesktopTexts;
globalThis.nodSetDesktopTextLanguage = setDesktopTextLanguage;
