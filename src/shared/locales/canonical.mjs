export const languageCodes = new Set([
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
]);

export function canonicalLanguage(value) {
  if (typeof value !== 'string') return null;
  try {
    const [locale] = Intl.getCanonicalLocales(value.trim());
    if (!locale) return null;
    const code = locale.toLowerCase().split('-')[0];
    return languageCodes.has(code) ? code : null;
  } catch {
    return null;
  }
}
