import { canonicalLanguage as canonicalizeLanguage, languageCodes } from './canonical.mjs';

export type LanguageCode =
  | 'bg'
  | 'cs'
  | 'da'
  | 'de'
  | 'el'
  | 'en'
  | 'es'
  | 'et'
  | 'fi'
  | 'fr'
  | 'ga'
  | 'he'
  | 'hr'
  | 'hu'
  | 'it'
  | 'lt'
  | 'lv'
  | 'mt'
  | 'nl'
  | 'pl'
  | 'pt'
  | 'ro'
  | 'sk'
  | 'sl'
  | 'sv';
export type LanguageDirection = 'ltr' | 'rtl';

export interface Language {
  code: LanguageCode;
  name: string;
  dir: LanguageDirection;
}

export const fallbackLanguage: LanguageCode = 'en';

export const languages: Record<LanguageCode, Language> = {
  bg: { code: 'bg', name: 'Български', dir: 'ltr' },
  cs: { code: 'cs', name: 'Čeština', dir: 'ltr' },
  da: { code: 'da', name: 'Dansk', dir: 'ltr' },
  de: { code: 'de', name: 'Deutsch', dir: 'ltr' },
  el: { code: 'el', name: 'Ελληνικά', dir: 'ltr' },
  en: { code: 'en', name: 'English', dir: 'ltr' },
  es: { code: 'es', name: 'Español', dir: 'ltr' },
  et: { code: 'et', name: 'Eesti', dir: 'ltr' },
  fi: { code: 'fi', name: 'Suomi', dir: 'ltr' },
  fr: { code: 'fr', name: 'Français', dir: 'ltr' },
  ga: { code: 'ga', name: 'Gaeilge', dir: 'ltr' },
  he: { code: 'he', name: 'עברית', dir: 'rtl' },
  hr: { code: 'hr', name: 'Hrvatski', dir: 'ltr' },
  hu: { code: 'hu', name: 'Magyar', dir: 'ltr' },
  it: { code: 'it', name: 'Italiano', dir: 'ltr' },
  lt: { code: 'lt', name: 'Lietuvių', dir: 'ltr' },
  lv: { code: 'lv', name: 'Latviešu', dir: 'ltr' },
  mt: { code: 'mt', name: 'Malti', dir: 'ltr' },
  nl: { code: 'nl', name: 'Nederlands', dir: 'ltr' },
  pl: { code: 'pl', name: 'Polski', dir: 'ltr' },
  pt: { code: 'pt', name: 'Português', dir: 'ltr' },
  ro: { code: 'ro', name: 'Română', dir: 'ltr' },
  sk: { code: 'sk', name: 'Slovenčina', dir: 'ltr' },
  sl: { code: 'sl', name: 'Slovenščina', dir: 'ltr' },
  sv: { code: 'sv', name: 'Svenska', dir: 'ltr' },
};

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && languageCodes.has(value) && Object.hasOwn(languages, value);
}

export function canonicalLanguage(value: unknown): LanguageCode | null {
  const code = canonicalizeLanguage(value);
  return isLanguageCode(code) ? code : null;
}

export function languageDir(code: string | null | undefined): LanguageDirection {
  return isLanguageCode(code) ? languages[code].dir : 'ltr';
}

export function resolveLanguage(candidates: Iterable<string>): LanguageCode | null {
  const bases: LanguageCode[] = [];
  for (const candidate of candidates) {
    const value = String(candidate).toLowerCase();
    if (isLanguageCode(value)) return value;
    const base = value.split('-')[0];
    if (isLanguageCode(base)) bases.push(base);
  }
  return bases[0] ?? null;
}
