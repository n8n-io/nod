import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { IntlMessageFormat } from 'intl-messageformat';
import { JSDOM } from 'jsdom';
import pg from 'pg';
import {
  canonicalLanguage,
  fallbackLanguage,
  isLanguageCode,
  languageDir,
  languages,
  resolveLanguage,
  type LanguageCode,
} from '../src/shared/locales/index.ts';
import { loadTranslations } from '../src/shared/locales/catalogs.ts';
import { settingsSections } from '../src/web/lib/settings-sections.ts';
import { sidebarItems } from '../src/web/lib/navigation.ts';

const translations = Object.fromEntries(
  await Promise.all(
    (Object.keys(languages) as LanguageCode[]).map(async (code) => [
      code,
      await loadTranslations(code),
    ]),
  ),
) as Record<LanguageCode, Record<string, object>>;

function flatten(value: unknown, prefix = ''): Map<string, string> {
  const leaves = new Map<string, string>();
  if (typeof value === 'string') leaves.set(prefix, value);
  else if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value))
      for (const [path, leaf] of flatten(child, prefix ? `${prefix}.${key}` : key))
        leaves.set(path, leaf);
  return leaves;
}

function collect(
  node: unknown,
  out: {
    args: Set<string>;
    tags: Set<string>;
    plurals: Map<string, Set<string>>;
    pounds: number;
  },
): void {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const entry = node as Record<string, unknown>;
  if (typeof entry.variableName === 'string') out.args.add(entry.variableName);
  if (typeof entry.tag === 'string') out.tags.add(entry.tag);
  if (typeof entry.pluralType === 'string' && typeof entry.value === 'string') {
    const cases = out.plurals.get(entry.value) ?? new Set<string>();
    for (const option of Object.keys((entry.options ?? {}) as Record<string, unknown>))
      cases.add(option);
    out.plurals.set(entry.value, cases);
  }
  if (entry.type === 'pound') out.pounds++;
  for (const child of Object.values(entry)) collect(child, out);
}

function messageArguments(locale: string, message: string) {
  const formatter = new IntlMessageFormat(message, locale, undefined, { ignoreTag: true });
  const ast = (formatter as unknown as { ast: unknown }).ast;
  const out = {
    args: new Set<string>(),
    tags: new Set<string>(),
    plurals: new Map<string, Set<string>>(),
    pounds: 0,
  };
  collect(ast, out);
  for (const match of message.matchAll(/<\/?([a-zA-Z][\w-]*|\d+)>/g)) out.tags.add(match[1]);
  return out;
}

function messages(code: LanguageCode, namespace: string) {
  return flatten(translations[code][namespace], namespace);
}

test('every language has the same namespaces, keys and non-empty messages', () => {
  const namespaces = Object.keys(translations.en);
  assert.ok(namespaces.length > 0);
  for (const code of Object.keys(translations) as LanguageCode[]) {
    assert.deepEqual(Object.keys(translations[code]).sort(), [...namespaces].sort());
    for (const namespace of namespaces) {
      const english = messages('en', namespace);
      const translated = messages(code, namespace);
      assert.deepEqual(
        [...english.keys()].filter((key) => !translated.has(key)),
        [],
        `${code}/${namespace} is missing keys`,
      );
      assert.deepEqual(
        [...translated.keys()].filter((key) => !english.has(key)),
        [],
        `${code}/${namespace} has extra keys`,
      );
      for (const [key, value] of translated) {
        assert.ok(value.trim().length > 0, `${code}/${key} is empty`);
        new IntlMessageFormat(value, code, undefined, { ignoreTag: true });
      }
    }
  }
});

test('translations preserve ICU arguments, tags, plurals and number marks', () => {
  const samples = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 17, 20, 21, 100, 101, 1000, 1000001];
  for (const code of Object.keys(translations) as LanguageCode[]) {
    if (code === fallbackLanguage) continue;
    const observed = new Set<string>(
      samples.map((value) => new Intl.PluralRules(code).select(value)),
    );
    for (const namespace of Object.keys(translations.en)) {
      const english = messages('en', namespace);
      const translated = messages(code, namespace);
      for (const [key, sourceMessage] of english) {
        const source = messageArguments('en', sourceMessage);
        const target = messageArguments(code, translated.get(key)!);
        assert.deepEqual(
          [...target.args].sort(),
          [...source.args].sort(),
          `${code}/${key} arguments`,
        );
        assert.deepEqual([...target.tags].sort(), [...source.tags].sort(), `${code}/${key} tags`);
        assert.equal(target.pounds, source.pounds, `${code}/${key} number marks`);
        assert.deepEqual(
          [...target.plurals.keys()].sort(),
          [...source.plurals.keys()].sort(),
          `${code}/${key} plural arguments`,
        );
        for (const [argument, sourceCases] of source.plurals) {
          const targetCases = target.plurals.get(argument)!;
          assert.ok(sourceCases.has('other') && targetCases.has('other'));
          for (const used of targetCases)
            assert.ok(
              used === 'other' || used.startsWith('=') || observed.has(used),
              `${code}/${key} uses unsupported plural case ${used}`,
            );
        }
      }
    }
  }
});

test('the registry canonicalizes browser languages and applies RTL direction', () => {
  assert.equal(fallbackLanguage, 'en');
  assert.equal(canonicalLanguage('fr-FR'), 'fr');
  assert.equal(canonicalLanguage('he-IL'), 'he');
  assert.equal(canonicalLanguage('fr_FR'), null);
  assert.equal(canonicalLanguage('ja-JP'), null);
  assert.equal(canonicalLanguage('zz'), null);
  assert.ok(isLanguageCode('en'));
  assert.ok(!isLanguageCode('xx'));
  assert.ok(!isLanguageCode(42));
  assert.equal(languageDir('he'), 'rtl');
  assert.equal(languageDir('fr'), 'ltr');
  assert.equal(languageDir('xx'), 'ltr');
  assert.equal(languageDir(null), 'ltr');
  assert.equal(resolveLanguage(['de', 'fr-FR']), 'de');
  assert.equal(resolveLanguage(['zz', 'fr-FR']), 'fr');
  assert.equal(resolveLanguage(['he-IL']), 'he');
  assert.equal(resolveLanguage([]), null);
  assert.equal(languages.he.name, 'עברית');
});

test('preferences accept registered languages and preserve explicit clears', async () => {
  const { validatePreferences } = await import('../src/server/preferences.ts');
  assert.deepEqual(validatePreferences({ language: 'fr-FR' }), { language: 'fr' });
  assert.deepEqual(validatePreferences({ language: 'he-IL' }), { language: 'he' });
  assert.deepEqual(validatePreferences({ language: null }), { language: null });
  assert.throws(() => validatePreferences({ language: 'ja-JP' }), /supported language/);
  assert.throws(() => validatePreferences({ language: 'zz' }), /supported language/);
});

test('literal source keys and stable navigation ids resolve in the catalogs', async () => {
  const files = [
    'src/web/components/settings-preferences.tsx',
    'src/web/components/settings-nav.tsx',
    'src/web/components/page-title.tsx',
    'src/web/components/bots.tsx',
    'src/web/pages/chat/chat-search.tsx',
  ];
  const catalogs = new Map<string, Map<string, string>>();
  for (const code of Object.keys(translations) as LanguageCode[])
    for (const namespace of Object.keys(translations[code]))
      catalogs.set(`${code}/${namespace}`, messages(code, namespace));
  const hasKey = (key: string) => {
    const [namespace, ...rest] = key.split(':');
    if (rest.length)
      return catalogs.get(`en/${namespace}`)?.has(`${namespace}.${rest.join(':')}`) ?? false;
    for (const [name, values] of catalogs)
      if (name.startsWith('en/')) {
        const namespace = name.slice(3);
        if (values.has(`${namespace}.${key}`)) return true;
      }
    return false;
  };
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const keys = [
      ...source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g),
      ...source.matchAll(/\bi18nKey=['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    for (const key of keys) assert.ok(hasKey(key), `${file} references missing key ${key}`);
  }
  for (const item of sidebarItems)
    assert.ok(
      messages('en', 'nav').has(`nav.${item.labelKey}`),
      `missing nav key ${item.labelKey}`,
    );
  for (const section of settingsSections)
    assert.ok(messages('en', 'settings').has(`settings.sections.${section.id}`));
});

test('language selection loads catalogs, updates direction and falls back to English', async (t) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://example.test/',
  });
  const names = [
    'window',
    'document',
    'localStorage',
    'navigator',
    'location',
    'matchMedia',
    'fetch',
  ] as const;
  const previous = new Map(
    names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  );
  for (const name of names)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: dom.window[name],
    });
  Object.defineProperty(dom.window.navigator, 'languages', {
    configurable: true,
    value: ['fr-FR'],
  });
  Object.defineProperty(dom.window.navigator, 'language', {
    configurable: true,
    value: 'fr-FR',
  });
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    writable: true,
    value: dom.window.location,
  });
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    writable: true,
    value: () => ({ matches: false }),
  });
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: async () => {
      throw new Error('Synthetic startup catalog load failure');
    },
  });
  t.after(() => {
    dom.window.close();
    for (const [name, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
  });
  const {
    default: i18n,
    i18nReady,
    setUiLanguage,
    currentLanguage,
    currentDirection,
  } = await import('../src/web/lib/i18n.ts');
  await i18nReady;
  await setUiLanguage('he');
  assert.equal(currentLanguage(), 'he');
  assert.equal(currentDirection(), 'rtl');
  assert.equal(dom.window.document.documentElement.lang, 'he');
  assert.equal(dom.window.document.documentElement.dir, 'rtl');
  assert.notEqual(i18n.t('nav:chat'), 'Chat');
  await setUiLanguage(null);
  assert.equal(currentLanguage(), 'fr');
  assert.equal(i18n.t('nav:chat'), messages('fr', 'nav').get('nav.chat'));
  assert.deepEqual(i18n.options.fallbackLng, ['en']);
  assert.equal(i18n.t('nav:chat', { lng: 'not-a-language' }), 'Chat');
  const frenchNav = i18n.getResourceBundle('fr', 'nav');
  i18n.removeResourceBundle('fr', 'nav');
  assert.equal(i18n.t('nav:chat', { lng: 'fr' }), 'Chat');
  i18n.addResourceBundle('fr', 'nav', frenchNav, true, true);
  await setUiLanguage('en');
  const { dateFormatFrom, formatCalendarDate, setDateFormat, syncDateFormat } =
    await import('../src/web/lib/date-format.ts');
  const preferences = {
    locale: 'en-GB',
    language: 'he',
    hourCycle: 'h23' as const,
    timeZone: 'UTC',
  };
  let changes = 0;
  const countChange = () => {
    changes++;
  };
  i18n.on('languageChanged', countChange);
  try {
    const first = syncDateFormat(preferences);
    const duplicate = syncDateFormat(preferences);
    assert.equal(duplicate, first);
    await first;
    assert.equal(currentLanguage(), 'he');
    assert.match(dateFormatFrom(preferences).locale, /^he/);
    const hebrewDate = formatCalendarDate('2026-01-02');
    const changeCount = changes;
    await syncDateFormat(preferences);
    assert.equal(changes, changeCount);
    setDateFormat(preferences);
    assert.equal(changes, changeCount);
    await setUiLanguage('en');
    assert.equal(changes, changeCount + 1);
    assert.notEqual(formatCalendarDate('2026-01-02'), hebrewDate);
    const automatic = { ...preferences, language: null };
    await syncDateFormat(automatic);
    assert.equal(currentLanguage(), 'fr');
    const automaticChanges = changes;
    await syncDateFormat(automatic);
    assert.equal(changes, automaticChanges);
  } finally {
    i18n.off('languageChanged', countChange);
    await setUiLanguage('en');
  }
  Object.defineProperty(dom.window.navigator, 'languages', {
    configurable: true,
    value: ['he-IL'],
  });
  Object.defineProperty(dom.window.navigator, 'language', {
    configurable: true,
    value: 'he-IL',
  });
  const { applyPreferences: applyStartupPreferences } = await import('../desktop/ui/startup.ts');
  await applyStartupPreferences({ theme: 'system', language: null, resolvedTheme: 'light' });
  assert.equal(dom.window.document.documentElement.lang, 'he');
  assert.equal(dom.window.document.documentElement.dir, 'rtl');
  await applyStartupPreferences({ theme: 'system', language: 'fr' });
  assert.equal(dom.window.document.documentElement.lang, 'fr');
  assert.equal(dom.window.document.documentElement.dir, 'ltr');
});

test('desktop preferences synchronize a canonical language through the save path', async (t) => {
  const directory = await mkdtemp(join('/tmp/opencode', 'nod-i18n-desktop-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { createAppPreferencesStore } = await import('../desktop/main/app-preferences.mjs');
  let saved = {
    locale: null,
    language: null,
    timeZone: null,
    hourCycle: 'auto',
    quietHoursEnabled: true,
    quietStart: '22:00',
    quietEnd: '08:00',
  };
  const patches: unknown[] = [];
  const request = async (_path: string, options: { method?: string; body?: string } = {}) => {
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body!);
      patches.push(patch);
      saved = { ...saved, ...patch };
      return Response.json(saved);
    }
    return Response.json(saved);
  };
  const path = join(directory, 'preferences.json');
  const store = createAppPreferencesStore(path, { request, isReady: () => true });
  await store.get();
  const changed = await store.save({ language: 'fr-FR' });
  assert.equal(changed.preferences.language, 'fr');
  assert.deepEqual(patches, [{ language: 'fr' }]);
  const reloaded = createAppPreferencesStore(path, { request, isReady: () => true });
  assert.equal((await reloaded.get()).preferences.language, 'fr');
});

test(
  'language selection is saved and reloaded from the preferences database',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `test_i18n_${randomUUID().replaceAll('-', '')}`;
    const root = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await root.query(`CREATE SCHEMA ${schema}`);
    const database = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
      max: 2,
    });
    t.after(async () => {
      await database.end();
      await root.query(`DROP SCHEMA ${schema} CASCADE`);
      await root.end();
    });
    await database.query(`CREATE TABLE preferences (
      owner_id text PRIMARY KEY,
      notification_rule text NOT NULL DEFAULT '',
      rules text NOT NULL DEFAULT '',
      time_zone text,
      quiet_start text NOT NULL DEFAULT '22:00',
      quiet_end text NOT NULL DEFAULT '08:00',
      quiet_hours_enabled boolean NOT NULL DEFAULT true,
      locale text,
      language text,
      hour_cycle text NOT NULL DEFAULT 'auto',
      speech_voice text,
      speech_reply text NOT NULL DEFAULT 'auto',
      proactive_paused boolean NOT NULL DEFAULT true,
      local_files_enabled boolean NOT NULL DEFAULT false
    )`);
    const { createPreferencesStore } = await import('../src/server/preferences.ts');
    const owner = 'synthetic-i18n-owner';
    const store = createPreferencesStore(database, owner);
    const saved = await store.update({ language: 'fr-FR' });
    assert.equal(saved.language, 'fr');
    const row = await database.query('SELECT language FROM preferences WHERE owner_id=$1', [owner]);
    assert.equal(row.rows[0].language, 'fr');
    const reloaded = await createPreferencesStore(database, owner).get();
    assert.equal(reloaded.language, 'fr');
    await store.update({ language: 'he' }, 'owner', { initializeLanguage: true });
    assert.equal((await store.get()).language, 'fr');
    await store.update({ language: 'he' });
    assert.equal((await createPreferencesStore(database, owner).get()).language, 'he');
    await store.update({ language: null });
    assert.equal((await createPreferencesStore(database, owner).get()).language, null);
  },
);
