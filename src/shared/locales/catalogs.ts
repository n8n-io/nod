import enResources from './en';
import type { LanguageCode } from './index';

export type LocaleTranslations = Record<string, object>;

export const englishTranslations: LocaleTranslations = enResources;

const loaders: Record<LanguageCode, () => Promise<{ default: LocaleTranslations }>> = {
  bg: () => import('./bg'),
  cs: () => import('./cs'),
  da: () => import('./da'),
  de: () => import('./de'),
  el: () => import('./el'),
  en: () => Promise.resolve({ default: enResources }),
  es: () => import('./es'),
  et: () => import('./et'),
  fi: () => import('./fi'),
  fr: () => import('./fr'),
  ga: () => import('./ga'),
  he: () => import('./he'),
  hr: () => import('./hr'),
  hu: () => import('./hu'),
  it: () => import('./it'),
  lt: () => import('./lt'),
  lv: () => import('./lv'),
  mt: () => import('./mt'),
  nl: () => import('./nl'),
  pl: () => import('./pl'),
  pt: () => import('./pt'),
  ro: () => import('./ro'),
  sk: () => import('./sk'),
  sl: () => import('./sl'),
  sv: () => import('./sv'),
};

export async function loadTranslations(code: LanguageCode): Promise<LocaleTranslations> {
  return (await loaders[code]()).default;
}
