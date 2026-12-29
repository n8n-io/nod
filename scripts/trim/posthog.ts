import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cut, shake, type Cuts } from './code.ts';
import type { Trim } from './index.ts';

const version = '1.460.0';
const packages = join(import.meta.dirname, '../../node_modules');

const settings = {
  advanced_disable_decide: false,
  advanced_disable_feature_flags_on_first_load: false,
  advanced_enable_surveys: true,
  advanced_feature_flags_dedup_per_session: false,
  advanced_only_evaluate_survey_feature_flags: true,
  api_transport: undefined,
  cookieless_mode: undefined,
  custom_blocked_useragents: [],
  disable_beacon: undefined,
  disable_surveys_automatic_display: true,
  evaluation_contexts: undefined,
  evaluation_environments: undefined,
  feature_flag_cache_ttl_ms: undefined,
  fetch_options: undefined,
  flag_keys: undefined,
  flags_api_host: null,
  metrics: undefined,
  override_display_language: undefined,
  persistence: 'memory',
  persistence_save_debounce_ms: 0,
  prepare_external_dependency_stylesheet: undefined,
  property_denylist: [],
  rate_limiting: undefined,
  remote_config_refresh_interval_ms: undefined,
  rewriteRequestPath: undefined,
  surveys: undefined,
  ui_host: null,
};

const helpers: Record<string, string> = {
  __assign: 'Object.assign',
  __read: '(value, count) => [...value].slice(0, count)',
  __spreadArray: '(to, from) => to.concat([...from])',
  __values: '(value) => value[Symbol.iterator]()',
};

const cuts: Record<string, Cuts> = {
  'config.js': {
    swap: [
      [
        '__importDefault(require("../package.json"))',
        `{ default: { version: ${JSON.stringify(version)} } }`,
      ],
    ],
  },
  'browser-surveys.js': {
    drop: [
      'var compatibilityContexts',
      'var context = compatibilityContexts',
      'if (!context)',
      'return context;',
    ],
  },
  'posthog-featureflags.js': {
    drop: ['Object.defineProperty(PostHogFeatureFlags.prototype, "_crossTabPersistence"'],
  },
};

function fixed(code: string) {
  for (const [name, value] of Object.entries(settings)) {
    const text = value === undefined ? 'void 0' : JSON.stringify(value);
    const optional = new RegExp(
      `(\\w+) === null \\|\\| \\1 === void 0 \\? void 0 : \\1\\.${name}\\b`,
      'g',
    );
    const direct = new RegExp(
      `(?<![\\w.])(?:_?this\\.)?(?:_?instance\\.)?_?config\\.${name}\\b`,
      'g',
    );
    code = code.replace(optional, text).replace(direct, text);
  }
  return code;
}

function modern(code: string) {
  const names: string[] = [];
  const result = code
    .replace(/^"use strict";\n/, '')
    .replace(/^Object\.defineProperty\(exports, "__esModule".*\n/m, '')
    .replace(/^(?:exports\.\w+ = )+void 0;\n/gm, '')
    .replace(/^var (__\w+) = \(this && this\.\1\) \|\| [^]*?^\S.*\n/gm, (text, name) => {
      if (/^__(?:createBinding|exportStar|importDefault)$/.test(name)) return '';
      return helpers[name] ? `const ${name} = ${helpers[name]};\n` : text;
    })
    .replace(
      /^var (\w+) = (?:__importDefault\()?require\("([^"]+)"\)\)?;$/gm,
      'import * as $1 from "$2";',
    )
    .replace(/^__exportStar\(require\("([^"]+)"\), exports\);$/gm, 'export * from "$1";')
    .replace(
      /^Object\.defineProperty\(exports, "(\w+)", \{ enumerable: true, get: function \(\) \{ return (\w+)\.\1; \} \}\);$/gm,
      (_, name, from) => {
        names.push(`_${name} as ${name}`);
        return `const _${name} = ${from}.${name};`;
      },
    )
    .replace(/^exports\.(\w+) = ([A-Za-z_]\w*);$/gm, (_, name, value) => {
      names.push(`${value} as ${name}`);
      return '';
    })
    .replace(/^exports\.default = /gm, 'export default ')
    .replace(/^exports\.(\w+) = /gm, 'export var $1 = ')
    .replace(/\bexports\.(\w+)/g, '$1')
    .replace(
      /_super\.call\(this, (.*)\) \|\| this;/g,
      'Reflect.construct(_super, [$1], new.target);',
    )
    .replaceAll('/** @class */', '/* @__PURE__ */');
  return `${result}\nexport { ${names.join(', ')} };`;
}

const removed = new Set<string>();

const checked = 'ac17604fff486c88';

function uses(code: string) {
  if (!code.includes('.init(posthogConfig.key')) return false;
  const parts = [
    /\.init\(posthogConfig\.key, \{[^]*?^ {4}\}\);/m,
    /const sdkProperties = \[[^]*?\];/,
  ].map((pattern) => pattern.exec(code)?.[0]);
  const now = createHash('sha256').update(parts.join()).digest('hex').slice(0, 16);
  if (now !== checked)
    throw new Error(
      `the options or kept properties changed. Make posthog/client.js handle them, compare it with the full library, then set checked to ${now}`,
    );
  return true;
}

export const posthog: Trim = {
  name: 'posthog-js',
  version,
  uses,
  bundle: {
    'dist/module.no-external.js': {
      entry: 'posthog/client.js',
      roots: [
        '__request_queue',
        '_send_request',
        'capture',
        'getActiveMatchingSurveys',
        'init',
        'onFeatureFlags',
        'onSurveysLoaded',
        'reloadFeatureFlags',
        'reset',
        'set_config',
      ],
      removed,
    },
  },
  rewrite(path) {
    if (path === 'dist/surveys.js') return 'export const included = true;';
    if (!path.startsWith('lib/src/')) return null;
    const code = readFileSync(join(packages, 'posthog-js', path), 'utf8');
    return fixed(modern(cut(code, cuts[path.slice(8)] ?? {})));
  },
};

const survey: Record<string, { names: string[]; roots?: string[] } & Cuts> = {
  'dist/surveys-renderer.mjs': {
    names: ['generateSurveys'],
    roots: ['getActiveMatchingSurveys', 'cancelSurvey'],
    drop: [
      'dispose() {',
      'clearInMemoryInProgressSurveyState() {',
      'this.handlePageUnload = ',
      'this._languageChangeListener = ()',
      "addEventListener(window, 'languagechange'",
      'this._unsubscribeFeatureFlags = posthog.client',
      'surveyManager.startAutomaticDisplay()',
    ],
  },
  'dist/surveys/surveys-extension-utils.mjs': {
    names: [
      'canActivateRepeatedly',
      'doesSurveyDeviceTypesMatch',
      'doesSurveyMatchSelector',
      'doesSurveyUrlMatch',
      'getSurveySeen',
      'hasWaitPeriodPassed',
    ],
    drop: ['const SurveyContext = '],
  },
};

export const posthogCommon: Trim = {
  name: '@posthog/browser-common',
  version: '0.16.19',
  rewrite(path) {
    const code = readFileSync(join(packages, '@posthog/browser-common', path), 'utf8');
    if (path === 'dist/feature-flags.mjs')
      return cut(code, {
        swap: [["if (!options.send_event && 'send_event' in options)", 'if (true)']],
      });
    if (!survey[path]) return null;
    const { names, roots = [], ...cuts } = survey[path];
    const list = /^export \{ .* \};$/m;
    if (!list.test(code)) throw new Error('found no export list');
    return shake(cut(code, cuts).replace(list, `export { ${names.join(', ')} };`), roots, removed);
  },
};
