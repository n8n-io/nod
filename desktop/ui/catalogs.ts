import enResources from '../../src/shared/locales/en';
import type { LanguageCode } from '../../src/shared/locales/index';

export type LocaleTranslations = Record<string, object>;

export const englishTranslations: LocaleTranslations = enResources;

const namespaces = Object.keys(englishTranslations);

export async function loadTranslations(code: LanguageCode): Promise<LocaleTranslations> {
  const entries = await Promise.all(
    namespaces.map(async (namespace) => {
      const response = await fetch(`./locales/${code}/${namespace}.json`);
      if (!response.ok) throw new Error(`Could not load the ${code}/${namespace} locale catalog.`);
      return [namespace, (await response.json()) as object] as const;
    }),
  );
  return Object.fromEntries(entries);
}
