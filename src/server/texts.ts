import i18next from 'i18next';
import ICU from 'i18next-icu';
import type { FastifyReply } from 'fastify';
import { createRequire } from 'node:module';
import {
  canonicalLanguage,
  fallbackLanguage,
  languages,
  type LanguageCode,
} from '../shared/locales/index.ts';

const require = createRequire(import.meta.url);
const loaders: Record<LanguageCode, () => Record<string, object>> = {
  bg: () => require('../shared/locales/bg/index.ts').default,
  cs: () => require('../shared/locales/cs/index.ts').default,
  da: () => require('../shared/locales/da/index.ts').default,
  de: () => require('../shared/locales/de/index.ts').default,
  el: () => require('../shared/locales/el/index.ts').default,
  en: () => require('../shared/locales/en/index.ts').default,
  es: () => require('../shared/locales/es/index.ts').default,
  et: () => require('../shared/locales/et/index.ts').default,
  fi: () => require('../shared/locales/fi/index.ts').default,
  fr: () => require('../shared/locales/fr/index.ts').default,
  ga: () => require('../shared/locales/ga/index.ts').default,
  he: () => require('../shared/locales/he/index.ts').default,
  hr: () => require('../shared/locales/hr/index.ts').default,
  hu: () => require('../shared/locales/hu/index.ts').default,
  it: () => require('../shared/locales/it/index.ts').default,
  lt: () => require('../shared/locales/lt/index.ts').default,
  lv: () => require('../shared/locales/lv/index.ts').default,
  mt: () => require('../shared/locales/mt/index.ts').default,
  nl: () => require('../shared/locales/nl/index.ts').default,
  pl: () => require('../shared/locales/pl/index.ts').default,
  pt: () => require('../shared/locales/pt/index.ts').default,
  ro: () => require('../shared/locales/ro/index.ts').default,
  sk: () => require('../shared/locales/sk/index.ts').default,
  sl: () => require('../shared/locales/sl/index.ts').default,
  sv: () => require('../shared/locales/sv/index.ts').default,
};

const catalogs = new Map<LanguageCode, Record<string, object>>();

function loadCatalog(code: LanguageCode): Record<string, object> {
  const existing = catalogs.get(code);
  if (existing) return existing;
  const catalog = loaders[code]();
  catalogs.set(code, catalog);
  return catalog;
}

const instance = i18next.use(ICU);
const english = loadCatalog(fallbackLanguage);
const namespaces = Object.keys(english);
const loadedLanguages = new Set<LanguageCode>([fallbackLanguage]);

void instance.init({
  resources: { [fallbackLanguage]: english },
  lng: fallbackLanguage,
  fallbackLng: fallbackLanguage,
  supportedLngs: Object.keys(languages),
  nonExplicitSupportedLngs: true,
  defaultNS: 'common',
  ns: namespaces,
  interpolation: { escapeValue: false },
  i18nFormat: { requiresOtherClause: true },
});

export type ServerText = ReturnType<typeof instance.getFixedT>;

export function serverTexts(language: string | null | undefined): ServerText {
  const code = canonicalLanguage(language) ?? fallbackLanguage;
  if (!loadedLanguages.has(code)) {
    const catalog = loadCatalog(code);
    for (const namespace of namespaces)
      instance.addResourceBundle(code, namespace, catalog[namespace], true, true);
    loadedLanguages.add(code);
  }
  return instance.getFixedT(code);
}

let ownerLanguage: string | null = null;

export function setOwnerLanguage(language: string | null | undefined) {
  ownerLanguage = canonicalLanguage(language);
}

export function ownerTextLanguage(): LanguageCode {
  return canonicalLanguage(ownerLanguage) ?? fallbackLanguage;
}

export function ownerFormatLocale(): string {
  const language = ownerTextLanguage();
  return language === 'en' ? 'en-GB' : language;
}

export function ownerText(): ServerText {
  return serverTexts(ownerLanguage);
}

export function localizedError(key: string, statusCode?: number) {
  return Object.assign(new Error(ownerText()(key)), {
    ...(statusCode === undefined ? {} : { statusCode }),
    messageKey: key,
  });
}

export function localizedReply(
  reply: FastifyReply,
  key: string,
  status = 400,
  extra: Record<string, unknown> = {},
  params?: Record<string, unknown>,
) {
  return reply.code(status).send({
    ...extra,
    error: params ? ownerText()(key, params) : ownerText()(key),
    messageKey: key,
  });
}

export default instance;
