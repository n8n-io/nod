import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { FastifyReply } from 'fastify';
import { IntlMessageFormat } from 'intl-messageformat';
import { JSDOM } from 'jsdom';
import pg from 'pg';
import ts from 'typescript';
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
import type { VaultActivityEntry, VaultActivityReason } from '../src/shared/contracts.ts';

const translations = Object.fromEntries(
  await Promise.all(
    (Object.keys(languages) as LanguageCode[]).map(async (code) => [
      code,
      await loadTranslations(code),
    ]),
  ),
) as Record<LanguageCode, Record<string, object>>;

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    }),
  );
  return files.flat();
}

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

test('dynamic keys and shared text helpers resolve in every locale', async () => {
  const { serverTexts } = await import('../src/server/texts.ts');
  const { vaultActivityTitle, vaultReasonText } = await import('../src/shared/vault-activity.ts');
  const { becauseText } = await import('../src/shared/trust.ts');
  const { senderLine } = await import('../src/shared/sender-apps.ts');
  const entry = {
    action: 'asked',
    reason: 'check_failed',
    origin: 'not a URL',
    itemKind: 'login',
  } as VaultActivityEntry;
  const idle = [...messages('en', 'common').keys()].filter((key) =>
    key.startsWith('common.liveLine.idle.'),
  );
  const vaultReasons = [...messages('en', 'common').keys()].filter((key) =>
    key.startsWith('common.vaultReason.'),
  );
  for (const code of Object.keys(translations) as LanguageCode[]) {
    const t = serverTexts(code);
    for (const key of idle) {
      const path = key.slice('common.'.length);
      assert.equal(t(path), messages(code, 'common').get(key), `${code}/${path}`);
      assert.notEqual(t(path), path, `${code}/${path} returned its key`);
    }
    for (const key of vaultReasons) {
      const path = key.slice('common.'.length);
      const reason = path.slice('vaultReason.'.length);
      assert.equal(
        vaultReasonText(reason as VaultActivityReason, t),
        messages(code, 'common').get(key),
      );
      assert.notEqual(t(path), path, `${code}/${path} returned its key`);
    }
    for (const path of ['server.schedules.runInProgress', 'server.errors.botRemoved']) {
      assert.equal(t(`common:${path}`), messages(code, 'common').get(`common.${path}`));
      assert.notEqual(t(`common:${path}`), `common:${path}`);
      if (code !== fallbackLanguage)
        assert.notEqual(
          t(`common:${path}`),
          messages(fallbackLanguage, 'common').get(`common.${path}`),
          `${code}/${path} is still English`,
        );
    }
    assert.equal(
      vaultActivityTitle(entry, 'en', t),
      t('vaultActivity.asked', { where: t('vaultActivity.website') }),
    );
    assert.equal(
      becauseText({ kind: 'message', text: 'synthetic' }, t),
      t('trustBecause.message', { quote: '“synthetic”' }),
    );
    assert.equal(
      senderLine(['linear'], t),
      `${t('senderApps.emailFromLead')} Linear. ${t('senderApps.offerClose', { count: 1 })}`,
    );
  }
});

test('schedule labels use catalog words in every locale', async () => {
  const { scheduleLabel, scheduleLabelWords } = await import('../src/shared/schedule-timing.ts');
  const { serverTexts } = await import('../src/server/texts.ts');
  for (const code of Object.keys(translations) as LanguageCode[]) {
    const t = serverTexts(code);
    const words = scheduleLabelWords((key, params) => t(key, params ?? {}), code);
    assert.equal(
      scheduleLabel('0 9 * * 1-5', undefined, words),
      t('settings:schedules.atTime', {
        frequency: t('settings:schedules.everyWeekday'),
        time: '09:00',
      }),
    );
    assert.equal(
      scheduleLabel('*/15 * * * *', undefined, words),
      t('settings:schedules.everyMinutes', { count: 15 }),
    );
  }
});

test('page and draft labels preserve stable choice values', async () => {
  const { appPageLabel } = await import('../src/shared/app-links.ts');
  const { draftSendLabel, presentationChoices } = await import('../src/shared/presentation.ts');
  const { choiceAnswerText } = await import('../src/shared/answer-text.ts');
  const { serverTexts } = await import('../src/server/texts.ts');
  for (const code of Object.keys(translations) as LanguageCode[]) {
    const t = serverTexts(code);
    const translate = (key: string, params?: Record<string, unknown>) => t(key, params ?? {});
    assert.equal(
      appPageLabel('/settings/models', translate),
      t('common:appPages.settingsSection', {
        settings: t('common:settings'),
        section: t('settings:sections.models'),
      }),
    );
    const [choice] = presentationChoices(
      { type: 'draft', status: 'draft' } as unknown as Parameters<typeof presentationChoices>[0],
      t,
    );
    assert.equal(choice.label, t('common:presentation.draftSend'));
    assert.equal(choice.value, draftSendLabel);
    assert.equal(
      choiceAnswerText([{ ...choice, id: '00000000-0000-4000-8000-000000000000' }]),
      draftSendLabel,
    );
  }
});

test('model failures use complete ICU messages in every locale', async () => {
  const { describeModelFailure, modelFailureAdvice, modelFailureAlternative } =
    await import('../src/shared/model-quota.ts');
  const { appPageLabel } = await import('../src/shared/app-links.ts');
  const { serverTexts } = await import('../src/server/texts.ts');
  const cases: Array<{
    kind: 'credits' | 'signin' | 'zero' | 'daily' | 'minute' | 'tpm' | 'rate';
    text: string;
    title: string;
    sentence: string;
    guidance: string;
    advice: string;
    delay?: number;
  }> = [
    {
      kind: 'credits',
      text: 'HTTP 402 Insufficient credits.',
      title: 'titleCredits',
      sentence: 'sentenceCredits',
      guidance: 'guidanceCredits',
      advice: 'adviceCredits',
    },
    {
      kind: 'signin',
      text: 'HTTP 401 invalid_api_key',
      title: 'titleSignIn',
      sentence: 'sentenceSignIn',
      guidance: 'guidanceSignIn',
      advice: '',
    },
    {
      kind: 'zero',
      text: 'HTTP 429: Quota exceeded. Limit: 0; quotaValue: 0',
      title: 'titleZeroQuota',
      sentence: 'sentenceZeroQuota',
      guidance: 'guidanceZeroQuota',
      advice: 'adviceZeroQuota',
    },
    {
      kind: 'daily',
      text: 'HTTP 429: Daily quota exceeded; retryDelay: 30s',
      title: 'titleDailyQuota',
      sentence: 'sentenceDaily',
      guidance: 'guidanceDailyRetry',
      advice: 'adviceDailyRetry',
      delay: 30,
    },
    {
      kind: 'daily',
      text: 'HTTP 429: Daily quota exceeded',
      title: 'titleDailyQuota',
      sentence: 'sentenceDaily',
      guidance: 'guidanceDaily',
      advice: 'adviceDaily',
    },
    {
      kind: 'minute',
      text: 'HTTP 429: quotaId: InputTokensPerMinute; retryDelay: 57s',
      title: 'titleMinuteQuota',
      sentence: 'sentenceMinute',
      guidance: 'guidanceMinuteRetry',
      advice: 'adviceMinuteRetry',
      delay: 57,
    },
    {
      kind: 'minute',
      text: 'HTTP 429: quotaId: InputTokensPerMinute',
      title: 'titleMinuteQuota',
      sentence: 'sentenceMinute',
      guidance: 'guidanceMinute',
      advice: 'adviceMinute',
    },
    {
      kind: 'tpm',
      text: 'Request too large: tokens per minute (TPM): Limit 6000, Requested 12000 (HTTP 413)',
      title: 'titleTpm',
      sentence: 'sentenceTpm',
      guidance: 'guidanceTpm',
      advice: 'adviceTpm',
    },
    {
      kind: 'rate',
      text: 'HTTP 429 Too many requests',
      title: 'titleRateLimit',
      sentence: 'sentenceRateLimit',
      guidance: 'guidanceRateLimit',
      advice: '',
    },
  ];
  for (const code of Object.keys(translations) as LanguageCode[]) {
    const t = serverTexts(code);
    const translate = (key: string, params?: Record<string, unknown>) => t(key, params ?? {});
    const who = t('common:modelFailure.genericProvider');
    const whose = t('common:modelFailure.genericProviderPossessive');
    const limit = t('common:modelFailure.limitInput');
    for (const item of cases) {
      const failure = describeModelFailure(item.text, translate);
      const delay = item.delay ? t('common:modelFailure.retrySecond', { count: item.delay }) : '';
      const sentenceParams =
        item.kind === 'credits' || item.kind === 'signin' || item.kind === 'zero'
          ? { who }
          : item.kind === 'tpm'
            ? { whose: whose.replace(/^The/, 'the') }
            : item.kind === 'minute'
              ? { whose, limit }
              : { whose };
      const extraParams = item.delay ? (item.kind === 'minute' ? { limit, delay } : { delay }) : {};
      assert.equal(failure?.title, t(`common:modelFailure.${item.title}`), `${code}/${item.kind}`);
      assert.equal(
        failure?.sentence,
        t(`common:modelFailure.${item.sentence}`, sentenceParams),
        `${code}/${item.kind} sentence`,
      );
      assert.equal(
        failure?.guidance,
        t(`common:modelFailure.${item.guidance}`, extraParams),
        `${code}/${item.kind} guidance`,
      );
      const adviceParams =
        item.kind === 'minute' ? { limit, ...(item.delay ? { delay } : {}) } : extraParams;
      const advice = modelFailureAdvice(item.text, translate);
      assert.equal(
        advice,
        item.advice ? t(`common:modelFailure.${item.advice}`, adviceParams) : '',
        `${code}/${item.kind} advice`,
      );
      assert.equal(
        describeModelFailure(`${item.text} ${advice}`.trim(), translate)?.details,
        item.text,
        `${code}/${item.kind} localized advice cleanup`,
      );
    }
    assert.equal(
      modelFailureAlternative(
        'Your Synthetic connection is also set up: you can switch to it in Settings > Models.',
        translate,
      ),
      t('common:modelFailure.alternative', {
        label: 'Synthetic',
        page: appPageLabel('/settings/models', translate),
      }),
    );
  }
});

test('localized replies interpolate French and Hebrew messages', async () => {
  const { localizedReply, serverTexts, setOwnerLanguage } = await import('../src/server/texts.ts');
  for (const code of ['fr', 'he'] as const) {
    const bodies: Array<{ error: string; messageKey: string }> = [];
    const reply = {
      code() {
        return reply;
      },
      send(body: { error: string; messageKey: string }) {
        bodies.push(body);
        return reply;
      },
    } as unknown as FastifyReply;
    setOwnerLanguage(code);
    try {
      localizedReply(reply, 'common:chat.spendingLimit', 400, {}, { limit: 100 });
    } finally {
      setOwnerLanguage(null);
    }
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].messageKey, 'common:chat.spendingLimit');
    assert.equal(bodies[0].error, serverTexts(code)('chat.spendingLimit', { limit: 100 }));
    assert.notEqual(bodies[0].error, messages(code, 'common').get('common.chat.spendingLimit'));
  }
});

test('browser errors resolve by stable code in every locale', async () => {
  const { browserErrorCodes, browserErrorMessage, browserErrorMessageKey } =
    await import('../src/shared/browser-errors.ts');
  const { BrowserActionError } = await import('../src/ports/computer.ts');
  const { serverTexts } = await import('../src/server/texts.ts');
  for (const code of Object.keys(translations) as LanguageCode[]) {
    const t = serverTexts(code);
    for (const errorCode of browserErrorCodes) {
      const key = `common:server.browserErrors.${errorCode}`;
      assert.equal(browserErrorMessageKey(errorCode), key);
      assert.equal(
        browserErrorMessage(errorCode, t),
        messages(code, 'common').get(`common.server.browserErrors.${errorCode}`),
      );
      assert.notEqual(browserErrorMessage(errorCode, t), key);
    }
  }
  assert.equal(browserErrorMessage('not-a-browser-error'), undefined);
  assert.equal(browserErrorMessageKey('not-a-browser-error'), undefined);
  assert.equal(
    new BrowserActionError('browser_not_open').messageKey,
    'common:server.browserErrors.browser_not_open',
  );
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
  const files = await sourceFiles('src/web');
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
  const namespaceNames = Object.keys(translations.en);
  const namespacedPattern = new RegExp(
    `['"](${namespaceNames.join('|')}):([A-Za-z0-9_.-]+)['"]`,
    'g',
  );
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const keys = [
      ...source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g),
      ...source.matchAll(/\bi18nKey=['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    for (const key of keys) assert.ok(hasKey(key), `${file} references missing key ${key}`);
    for (const match of source.matchAll(namespacedPattern)) {
      const [, namespace, path] = match;
      assert.ok(
        messages('en', namespace).has(`${namespace}.${path}`),
        `${file} references missing key ${namespace}:${path}`,
      );
    }
  }
  for (const item of sidebarItems)
    assert.ok(
      messages('en', 'nav').has(`nav.${item.labelKey}`),
      `missing nav key ${item.labelKey}`,
    );
  for (const section of settingsSections)
    assert.ok(messages('en', 'settings').has(`settings.sections.${section.id}`));
});

test('web modules do not evaluate translations while loading', async () => {
  const failures: string[] = [];
  for (const file of await sourceFiles('src/web')) {
    const source = ts.createSourceFile(
      file,
      await readFile(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node: ts.Node, insideFunction = false) => {
      const nested = insideFunction || ts.isFunctionLike(node);
      if (
        !nested &&
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 't' &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'i18n'
      ) {
        const position = source.getLineAndCharacterOfPosition(node.getStart(source));
        failures.push(`${file}:${position.line + 1}`);
      }
      ts.forEachChild(node, (child) => visit(child, nested));
    };
    visit(source);
  }
  assert.deepEqual(failures, []);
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
  const directory = await mkdtemp(join(tmpdir(), 'nod-i18n-desktop-'));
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
  'language preferences migrate legacy rows and persist isolated canonical values',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const schema = `test_i18n_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    const legacy = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
      max: 2,
    });
    const previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = databaseUrl.href;
    const texts = await import('../src/server/texts.ts');
    const previousOwnerLanguage = texts.ownerTextLanguage();
    let db: typeof import('../src/server/db.ts') | undefined;
    t.after(async () => {
      if (db) await db.pool.end().catch(() => {});
      await legacy.end().catch(() => {});
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      texts.setOwnerLanguage(previousOwnerLanguage);
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    await legacy.query(`CREATE TABLE preferences (
      owner_id text PRIMARY KEY,
      notification_rule text NOT NULL DEFAULT '',
      time_zone text,
      quiet_start text NOT NULL DEFAULT '22:00',
      quiet_end text NOT NULL DEFAULT '08:00',
      quiet_hours_enabled boolean NOT NULL DEFAULT true,
      locale text,
      hour_cycle text NOT NULL DEFAULT 'auto' CHECK (hour_cycle IN ('auto','h12','h23'))
    )`);
    const legacyOwner = 'synthetic-i18n-legacy';
    await legacy.query(
      `INSERT INTO preferences(
        owner_id,notification_rule,time_zone,quiet_start,quiet_end,quiet_hours_enabled,locale,hour_cycle
      ) VALUES($1,'legacy notifications','UTC','21:00','07:00',false,'en-GB','h23')`,
      [legacyOwner],
    );
    db = await import('../src/server/db.ts');
    await db.initializeDatabase();
    const migrated = await legacy.query(
      `SELECT language,notification_rule,time_zone,quiet_start,quiet_end,quiet_hours_enabled,locale,hour_cycle
       FROM preferences WHERE owner_id=$1`,
      [legacyOwner],
    );
    assert.deepEqual(migrated.rows[0], {
      language: null,
      notification_rule: 'legacy notifications',
      time_zone: 'UTC',
      quiet_start: '21:00',
      quiet_end: '07:00',
      quiet_hours_enabled: false,
      locale: 'en-GB',
      hour_cycle: 'h23',
    });
    await db.initializeDatabase();
    assert.deepEqual(
      (
        await legacy.query(
          `SELECT language,notification_rule,time_zone,quiet_start,quiet_end,quiet_hours_enabled,locale,hour_cycle
           FROM preferences WHERE owner_id=$1`,
          [legacyOwner],
        )
      ).rows[0],
      migrated.rows[0],
    );
    const { createPreferencesStore } = await import('../src/server/preferences.ts');
    const { transaction } = await import('../src/server/transaction.ts');
    const owner = 'synthetic-i18n-owner';
    const otherOwner = 'synthetic-i18n-other';
    const store = createPreferencesStore(db.pool, owner);
    const other = createPreferencesStore(db.pool, otherOwner);
    texts.setOwnerLanguage('en');
    const saved = await store.update({ language: 'fr-FR' });
    assert.equal(saved.language, 'fr');
    assert.equal(texts.ownerTextLanguage(), 'fr');
    assert.equal(
      texts.ownerText()('common:server.errors.linkInvalid'),
      texts.serverTexts('fr')('common:server.errors.linkInvalid'),
    );
    assert.equal((await createPreferencesStore(db.pool, owner).get()).language, 'fr');
    const preserved = await store.update({ language: 'he' }, 'owner', {
      initializeLanguage: true,
    });
    assert.equal(preserved.language, 'fr');
    assert.equal(texts.ownerTextLanguage(), 'fr');
    const changed = await store.update({ language: 'he' });
    assert.equal(changed.language, 'he');
    assert.equal(texts.ownerTextLanguage(), 'he');
    await assert.rejects(store.update({ language: 'not-a-language' }));
    assert.equal(texts.ownerTextLanguage(), 'he');
    assert.equal((await store.get()).language, 'he');
    await assert.rejects(
      transaction(async (client) => {
        await store.update({ language: 'de' }, 'owner', { client });
        assert.equal(texts.ownerTextLanguage(), 'he');
        throw new Error('synthetic language rollback');
      }, db.pool),
      /synthetic language rollback/,
    );
    assert.equal(texts.ownerTextLanguage(), 'he');
    assert.equal((await store.get()).language, 'he');
    const cleared = await store.update({ language: null });
    assert.equal(cleared.language, null);
    assert.equal(texts.ownerTextLanguage(), 'en');
    assert.equal(texts.ownerFormatLocale(), 'en-GB');
    assert.equal((await createPreferencesStore(db.pool, owner).get()).language, null);
    await other.update({ language: 'de' });
    assert.equal((await other.get()).language, 'de');
    assert.equal((await store.get()).language, null);
    await store.update({ language: null });
    const initializingOwner = 'synthetic-i18n-initializing';
    const initializing = createPreferencesStore(db.pool, initializingOwner);
    const initialized = await initializing.update({ language: 'es' }, 'system', {
      initializeLanguage: true,
    });
    assert.equal(initialized.language, 'es');
    const stillInitialized = await initializing.update({ language: 'it' }, 'system', {
      initializeLanguage: true,
    });
    assert.equal(stillInitialized.language, 'es');
    const analytical = createPreferencesStore(db.pool, 'synthetic-i18n-analytics', () => {});
    await analytical.update({ language: 'pt' });
    assert.equal(texts.ownerTextLanguage(), 'pt');
    await assert.rejects(
      transaction(async (client) => {
        await analytical.update({ language: 'nl' }, 'owner', { client });
        throw new Error('synthetic analytics rollback');
      }, db.pool),
      /synthetic analytics rollback/,
    );
    assert.equal(texts.ownerTextLanguage(), 'pt');
    const { createTriage } = await import('../src/server/triage.ts');
    const { ownerId } = await import('../src/server/config.ts');
    const { boss } = await import('../src/server/thread.ts');
    const { default: Fastify } = await import('fastify');
    const { registerLocalAccess } = await import('../src/server/access.ts');
    const routed = Fastify();
    const access = Fastify();
    const routePreferences = createPreferencesStore(db.pool, ownerId);
    const originalRoutePreferences = await routePreferences.get();
    try {
      const triage = createTriage({
        analytics: () => {},
        signal: async () => {},
        due: async () => {},
      });
      triage.registerRoutes(routed);
      const accessKey = randomBytes(32).toString('base64url');
      registerLocalAccess(access, 4310, {
        key: accessKey,
        saveLanguage: (language, initializeOnly) =>
          triage.updatePreferences({ language }, initializeOnly ? 'system' : 'owner', {
            initializeLanguage: initializeOnly,
          }),
      });
      const patched = await routed.inject({
        method: 'PATCH',
        url: '/api/preferences',
        payload: { language: 'fr-FR' },
      });
      assert.equal(patched.statusCode, 200);
      assert.equal((await routePreferences.get()).language, 'fr');
      assert.equal(texts.ownerTextLanguage(), 'fr');
      const rejected = await routed.inject({
        method: 'PATCH',
        url: '/api/preferences',
        payload: { language: 'not-a-language' },
      });
      assert.equal(rejected.statusCode, 400);
      assert.equal(texts.ownerTextLanguage(), 'fr');
      const cleared = await routed.inject({
        method: 'PATCH',
        url: '/api/preferences',
        payload: { language: null },
      });
      assert.equal(cleared.statusCode, 200);
      assert.equal(texts.ownerTextLanguage(), 'en');
      const exchange = (key: string, language: string, languageChanged: boolean) =>
        access.inject({
          method: 'POST',
          url: '/api/access',
          headers: { host: 'localhost:4310', origin: 'http://localhost:4310' },
          payload: { key, language, languageChanged },
        });
      const savedThroughAccess = await exchange(accessKey, 'de', true);
      assert.equal(savedThroughAccess.statusCode, 204);
      assert.equal((await routePreferences.get()).language, 'de');
      assert.equal(texts.ownerTextLanguage(), 'de');
      const rejectedAccess = await exchange('wrong', 'it', true);
      assert.equal(rejectedAccess.statusCode, 401);
      assert.equal((await routePreferences.get()).language, 'de');
      assert.equal(texts.ownerTextLanguage(), 'de');
      const initializedAccess = await exchange(accessKey, 'it', false);
      assert.equal(initializedAccess.statusCode, 204);
      assert.equal((await routePreferences.get()).language, 'de');
      assert.equal(texts.ownerTextLanguage(), 'de');
    } finally {
      await access.close();
      await routed.close();
      await boss.stop().catch(() => {});
      await routePreferences.update(originalRoutePreferences);
      texts.setOwnerLanguage(previousOwnerLanguage);
    }
  },
);

test('access language mapping validates the token before writing', async (t) => {
  const { default: Fastify } = await import('fastify');
  const { registerLocalAccess } = await import('../src/server/access.ts');
  const key = randomBytes(32).toString('base64url');
  const app = Fastify();
  t.after(() => app.close());
  const writes: Array<{ language: string; initializeOnly: boolean }> = [];
  registerLocalAccess(app, 4310, {
    key,
    saveLanguage: async (language, initializeOnly) => {
      writes.push({ language, initializeOnly });
    },
  });
  const exchange = (payload: object) =>
    app.inject({
      method: 'POST',
      url: '/api/access',
      headers: { host: 'localhost:4310', origin: 'http://localhost:4310' },
      payload,
    });
  const rejected = await exchange({ key: 'wrong', language: 'fr', languageChanged: false });
  assert.equal(rejected.statusCode, 401);
  assert.deepEqual(rejected.json(), {
    error: messages('en', 'common').get('common.server.errors.linkInvalid'),
    messageKey: 'common:server.errors.linkInvalid',
  });
  assert.deepEqual(writes, []);
  const invalid = await exchange({ key, language: 'not-a-language' });
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(writes, []);
  const initialized = await exchange({ key, language: 'fr-FR', languageChanged: false });
  assert.equal(initialized.statusCode, 204);
  assert.deepEqual(writes, [{ language: 'fr', initializeOnly: true }]);
  const changed = await exchange({ key, language: 'de', languageChanged: true });
  assert.equal(changed.statusCode, 204);
  assert.deepEqual(writes, [
    { language: 'fr', initializeOnly: true },
    { language: 'de', initializeOnly: false },
  ]);
});

test('access requests serialize language and claim only initializes it', async (t) => {
  const { connectToServer, claimAccess } = await import('../src/web/lib/session.ts');
  const { currentLanguage } = await import('../src/web/lib/i18n.ts');
  const bodies: unknown[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (path: string | URL | Request, options?: RequestInit) => {
      if (String(path) === '/api/access') bodies.push(JSON.parse(String(options?.body)));
      return new Response(null, { status: 204 });
    },
  );
  const failure = await connectToServer(' synthetic-token ', async () => true, {
    code: 'fr',
    changed: true,
  });
  assert.equal(failure, '');
  assert.deepEqual(bodies, [{ key: 'synthetic-token', language: 'fr', languageChanged: true }]);
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://example.test/#access=synthetic-claim',
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  t.after(() => {
    dom.window.close();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  assert.equal(await claimAccess(), true);
  assert.deepEqual(bodies.at(-1), {
    key: 'synthetic-claim',
    language: currentLanguage(),
    languageChanged: false,
  });
  assert.equal(dom.window.location.hash, '');
});

test('react access form submits the selected language as an explicit change', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'https://example.test/',
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    location: dom.window.location,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    Event: dom.window.Event,
    MouseEvent: dom.window.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0),
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  };
  const originals = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const { act } = await import('react');
  let unmount: (() => void) | undefined;
  t.after(async () => {
    if (unmount) await act(unmount);
    dom.window.close();
    for (const [key, descriptor] of originals)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
  });
  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { ServerAccess } = await import('../src/web/components/server-access.tsx');
  const { i18nReady, setUiLanguage } = await import('../src/web/lib/i18n.ts');
  await i18nReady;
  await setUiLanguage('en');
  const bodies: unknown[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (path: string | URL | Request, options?: RequestInit) => {
      if (String(path) === '/api/access') bodies.push(JSON.parse(String(options?.body)));
      return new Response(null, { status: 204 });
    },
  );
  const root = createRoot(dom.window.document.getElementById('root')!);
  unmount = () => root.unmount();
  await act(async () =>
    root.render(createElement(ServerAccess, { onConnected: async () => true })),
  );
  const select = dom.window.document.querySelector<HTMLSelectElement>('select[name="language"]')!;
  assert.equal(select.value, 'en');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(
      select,
      'fr',
    );
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  const input = dom.window.document.querySelector<HTMLInputElement>('input[name="token"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      ' synthetic-token ',
    );
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  const form = dom.window.document.querySelector('form')!;
  await act(async () => {
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(bodies, [{ key: 'synthetic-token', language: 'fr', languageChanged: true }]);
});
