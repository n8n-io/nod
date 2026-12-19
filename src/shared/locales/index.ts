import csResources from './cs';
import deResources from './de';
import elResources from './el';
import enResources from './en';
import esResources from './es';
import frResources from './fr';
import heResources from './he';
import huResources from './hu';
import itResources from './it';
import nlResources from './nl';
import plResources from './pl';
import ptResources from './pt';
import roResources from './ro';
import skResources from './sk';

export type LanguageCode =
  'cs' | 'de' | 'el' | 'en' | 'es' | 'fr' | 'he' | 'hu' | 'it' | 'nl' | 'pl' | 'pt' | 'ro' | 'sk';
export type LanguageDirection = 'ltr' | 'rtl';

export interface Language {
  code: LanguageCode;
  name: string;
  dir: LanguageDirection;
}

export const fallbackLanguage: LanguageCode = 'en';

export const languages: Record<LanguageCode, Language> = {
  cs: { code: 'cs', name: 'Čeština', dir: 'ltr' },
  de: { code: 'de', name: 'Deutsch', dir: 'ltr' },
  el: { code: 'el', name: 'Ελληνικά', dir: 'ltr' },
  en: { code: 'en', name: 'English', dir: 'ltr' },
  es: { code: 'es', name: 'Español', dir: 'ltr' },
  fr: { code: 'fr', name: 'Français', dir: 'ltr' },
  he: { code: 'he', name: 'עברית', dir: 'rtl' },
  hu: { code: 'hu', name: 'Magyar', dir: 'ltr' },
  it: { code: 'it', name: 'Italiano', dir: 'ltr' },
  nl: { code: 'nl', name: 'Nederlands', dir: 'ltr' },
  pl: { code: 'pl', name: 'Polski', dir: 'ltr' },
  pt: { code: 'pt', name: 'Português', dir: 'ltr' },
  ro: { code: 'ro', name: 'Română', dir: 'ltr' },
  sk: { code: 'sk', name: 'Slovenčina', dir: 'ltr' },
};

export const translations: Record<LanguageCode, Record<string, object>> = {
  cs: csResources,
  de: deResources,
  el: elResources,
  en: enResources,
  es: esResources,
  fr: frResources,
  he: heResources,
  hu: huResources,
  it: itResources,
  nl: nlResources,
  pl: plResources,
  pt: ptResources,
  ro: roResources,
  sk: skResources,
};

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && Object.hasOwn(languages, value);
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
