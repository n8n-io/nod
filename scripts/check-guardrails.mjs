import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const acceptLabel = 'guardrail-rise';
const reasonLine = /^Guardrail reason:[ \t]*(?<reason>\S.*)$/m;
const codeFile = /\.(?:[cm]?[jt]sx?|astro|vue|svelte)$/;
const lintConfig = '.oxlintrc.json';
const lintIgnore = '.eslintignore';
const packageFile = 'package.json';
const checkFiles = ['scripts/check-guardrails.mjs', '.github/workflows/guardrails.yml'];
const alwaysRead = [lintConfig, packageFile, ...checkFiles];
const anyLintConfig = /(?:^|\/)(?:\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s)$/;
const disableComment =
  /(?:\/\/+|\/\*+|^[ \t]*\*?)[ \t]*(?<directive>(?:oxlint|eslint)-disable[a-z-]*|@ts-(?:ignore|expect-error|nocheck))(?<rest>[^\n]*)/gm;
const namedImport = /import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{[^}]*\}\s*from\s*['"][^'"]+['"]/g;
const uiFolders = ['src/web/', 'desktop/ui/'];
const effectHomes = ['src/web/hooks/', 'src/web/ui/'];
const requestHomes = ['src/web/lib/', 'src/web/hooks/'];
const apiModule = String.raw`['"](?:\.{1,2}/)+(?:[\w.-]+/)*lib/api(?:\.[cm]?[jt]sx?)?['"]`;
const apiImport = new RegExp(
  String.raw`(?:^|;)[ \t]*(?:\/\*(?:(?!\*\/)[^])*\*\/[ \t]*)*(?<keyword>import|export)\s+(?<clause>(?:(?!\b(?:import|export)\b)[^'";])*?)\s*from\s*${apiModule}`,
  'gm',
);
const apiLoad = new RegExp(String.raw`import\s*\(\s*${apiModule}\s*\)`, 'g');
const lintCategories = [
  'correctness',
  'suspicious',
  'pedantic',
  'perf',
  'style',
  'restriction',
  'nursery',
];
const defaultLintPlugins = ['unicorn', 'typescript', 'oxc'];
const lintPlugins = [
  ...defaultLintPlugins,
  'react',
  'react-perf',
  'jsx-a11y',
  'import',
  'promise',
  'node',
  'jsdoc',
  'jest',
  'vitest',
  'nextjs',
  'vue',
];

function isError(setting) {
  const level = Array.isArray(setting) ? setting[0] : setting;
  return ['error', 'deny', 2].includes(level);
}

function notErrors(settings) {
  return Object.keys(settings ?? {}).filter((name) => !isError(settings[name]));
}

function weakenedLintEntries(config) {
  const overrides = (config.overrides ?? []).flatMap((override) => {
    const files = (override.files ?? []).join(',');
    return notErrors(override.rules).map((name) => `${files}:${name}`);
  });
  const categories = lintCategories.filter((name) => !isError(config.categories?.[name]));
  const plugins = config.plugins ?? defaultLintPlugins;
  return [
    ...notErrors(config.rules),
    ...overrides,
    ...categories.map((name) => `category:${name}`),
    ...lintPlugins.filter((name) => !plugins.includes(name)).map((name) => `plugin:${name}`),
    ...(config.ignorePatterns ?? []).map((pattern) => `ignore:${pattern}`),
    ...[config.extends ?? []].flat().map((path) => `extends:${path}`),
  ];
}

const eachOnce = (names) => Object.fromEntries(names.map((name) => [name, 1]));

function lintSwitchedOff(text, path) {
  if (path === lintConfig) return eachOnce(weakenedLintEntries(JSON.parse(text || '{}')));
  if (path !== lintIgnore) return 1;
  const patterns = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  return eachOnce(patterns.map((pattern) => `ignore:${pattern}`));
}

function disabledChecks(text) {
  const found = {};
  for (const { groups } of text.matchAll(disableComment)) {
    const listed = groups.directive.startsWith('@') ? '' : groups.rest.split(/\*\/|--/)[0];
    const names = listed
      .split(/[\s,]+/)
      .filter(Boolean)
      .toSorted()
      .join(',');
    const name = names ? `${groups.directive} ${names}` : groups.directive;
    found[name] = (found[name] ?? 0) + 1;
  }
  return found;
}

const within = (path, folders) => folders.some((folder) => path.startsWith(folder));
const uiCode = (path) => within(path, uiFolders) && codeFile.test(path);
const effectHome = (path) => within(path, effectHomes);

function usesOf(names) {
  const name = String.raw`(?<![\w$])(?<!typeof\s+(?:[\w$]+\.)*)(?:${names})(?![\w$])`;
  const mention = new RegExp(name, 'g');
  const call = new RegExp(String.raw`${name}\s*\(`, 'g');
  const rename = new RegExp(String.raw`${name}\s+as\s`, 'g');
  return (text) => {
    let renamed = 0;
    const code = text.replaceAll(namedImport, (clause) => {
      renamed += clause.match(rename)?.length ?? 0;
      return '';
    });
    const calls = code.match(call)?.length ?? 0;
    renamed += (code.match(mention)?.length ?? 0) - calls;
    return { calls, renamed };
  };
}

const effects = usesOf('use(?:Layout|Insertion)?Effect');
const timers = usesOf('set(?:Timeout|Interval)');
const deferrals = usesOf('requestAnimationFrame|requestIdleCallback|queueMicrotask');

function directRequests(text) {
  const names = [];
  let renamed = text.match(apiLoad)?.length ?? 0;
  for (const { groups } of text.matchAll(apiImport)) {
    if (/^type\s/.test(groups.clause)) continue;
    if (groups.keyword === 'export' && groups.clause.startsWith('*')) {
      renamed++;
      continue;
    }
    const namespace = /\*\s*as\s+([\w$]+)/.exec(groups.clause)?.[1];
    if (namespace) {
      const others = String.raw`\{(?:(?!\b(?:api|post)\b|\.{3})[^{}])*\}\s*=\s*${namespace}`;
      names.push(String.raw`${namespace}\s*\.\s*(?:api|post)`);
      names.push(String.raw`(?:\.{3}\s*)?${namespace}(?<!${others})(?!\s*\.\s*[\w$])`);
    }
    for (const binding of /\{([^}]*)\}/.exec(groups.clause)?.[1].split(',') ?? []) {
      const [, imported, local = imported] =
        /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(binding) ?? [];
      if (imported !== 'api' && imported !== 'post') continue;
      if (groups.keyword === 'export' || local !== imported) renamed++;
      if (groups.keyword === 'import') names.push(local);
    }
  }
  if (!names.length) return { calls: 0, renamed };
  const code = text.replaceAll(apiImport, '');
  const name = String.raw`(?<![\w$./'"\`-])(?<!typeof\s+)(?:${names.join('|')})(?![\w$/'"\`-])`;
  const calls = code.match(new RegExp(String.raw`${name}\s*[(<]`, 'g'))?.length ?? 0;
  const mentions = code.match(new RegExp(String.raw`${name}(?!\s*\??:)`, 'g'))?.length ?? 0;
  return { calls, renamed: renamed + mentions - calls };
}

const plainScript = /\.[cm]?[jt]s$/;
const wordPattern = /[\p{L}\p{N}_$]+/uy;
const spacePattern = /\s*/y;
const tagPattern = /[\p{L}\p{N}_$.:-]*/uy;
const valueEnds = new Set([')', ']', '}']);
const regexAfter = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'instanceof',
  'yield',
  'await',
]);
const blockAfter = new Set(['else', 'try', 'finally', 'do']);
const blockAfterParens = new Set(['if', 'for', 'while', 'switch', 'with']);

function sticky(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? '';
}

function readTokens(text, jsx, each) {
  const held = [];
  const failed = new Set();
  let elements = 0;
  let at = 0;
  let last;
  const push = (type, value = type) => {
    const token = { type, value };
    if (elements) held.push(token);
    else each(token);
    if (type !== 'comment') last = token;
  };
  const skipPast = (end, from) => {
    const found = text.indexOf(end, from);
    at = found < 0 ? text.length : found + end.length;
  };
  const skipSpace = () => {
    at += sticky(spacePattern, text, at).length;
  };
  const regexAllowed = () =>
    !last ||
    ((last.type === 'word' ? regexAfter.has(last.value) : last.type === 'punct') &&
      !valueEnds.has(last.value));
  const quoted = (quote) => {
    at++;
    while (at < text.length && text[at] !== quote && text[at] !== '\n')
      at += text[at] === '\\' ? 2 : 1;
    at++;
  };
  const regex = () => {
    let inClass = false;
    for (at++; at < text.length && text[at] !== '\n'; at++) {
      if (text[at] === '\\') at++;
      else if (text[at] === '[') inClass = true;
      else if (text[at] === ']') inClass = false;
      else if (text[at] === '/' && !inClass) {
        at++;
        at += sticky(wordPattern, text, at).length;
        return;
      }
    }
  };
  const container = () => {
    at++;
    push('punct', '{jsx');
    code(true);
  };
  const template = () => {
    at++;
    while (at < text.length && text[at] !== '`') {
      if (text.startsWith('${', at)) {
        at += 2;
        push('punct', '${');
        code(true);
      } else at += text[at] === '\\' ? 2 : 1;
    }
    at++;
  };
  function children(name) {
    if (name === 'script' || name === 'style') {
      const end = text.indexOf(`</${name}`, at);
      const inner = text.slice(at, end < 0 ? text.length : end);
      if (name === 'script') readTokens(inner, false, (token) => held.push(token));
      at += inner.length;
    }
    while (at < text.length) {
      if (text.startsWith('</', at)) {
        skipPast('>', at);
        return true;
      }
      if (text[at] === '<' && element()) push('jsx');
      else if (text[at] === '{') container();
      else at++;
    }
    return false;
  }
  function openTag(name) {
    if (!name && text[at] !== '>') return false;
    if (/^\s*(?:,|extends\b)/.test(text.slice(at, at + 20))) return false;
    while (at < text.length) {
      skipSpace();
      const attribute = sticky(tagPattern, text, at);
      if (text.startsWith('/>', at)) {
        at += 2;
        return true;
      }
      if (text[at] === '>') {
        at++;
        return children(name);
      }
      if (text[at] === '{') container();
      else if (!attribute) return false;
      else {
        at += attribute.length;
        skipSpace();
        if (text[at] !== '=') continue;
        at++;
        skipSpace();
        if (text[at] === '"' || text[at] === "'") skipPast(text[at], at + 1);
        else if (text[at] === '{') container();
        else if (text[at] !== '<' || !element()) return false;
      }
    }
    return false;
  }
  function element() {
    if (failed.has(at)) return false;
    const start = at;
    const kept = held.length;
    const before = last;
    at++;
    const name = sticky(tagPattern, text, at);
    at += name.length;
    elements++;
    const closed = openTag(name);
    elements--;
    if (closed) {
      if (!elements) for (const token of held.splice(0)) each(token);
      return true;
    }
    at = start;
    failed.add(start);
    held.length = kept;
    last = before;
    return false;
  }
  function code(nested) {
    let depth = 0;
    while (at < text.length) {
      const char = text[at];
      const name = sticky(wordPattern, text, at);
      if (/\s/.test(char)) at++;
      else if (name) {
        at += name.length;
        push('word', name);
      } else if (text.startsWith('//', at) || text.startsWith('/*', at)) {
        skipPast(text[at + 1] === '/' ? '\n' : '*/', at + 2);
        push('comment');
      } else if (char === '"' || char === "'") {
        quoted(char);
        push('string');
      } else if (char === '`') {
        template();
        push('string');
      } else if (char === '/' && regexAllowed()) {
        regex();
        push('regex');
      } else if (char === '<' && jsx && regexAllowed() && element()) push('jsx');
      else if (char === '}' && nested && !depth) {
        at++;
        return;
      } else {
        depth += char === '{' ? 1 : char === '}' ? -1 : 0;
        at++;
        push('punct', char);
      }
    }
  }
  code(false);
}

const objectAfter = new Set([
  ...[...regexAfter].filter((word) => word !== 'void'),
  'extends',
  'implements',
  'as',
  'satisfies',
  'keyof',
  'import',
  'export',
  'default',
  'from',
]);
const objectNext = new Set(['class', 'interface', 'enum']);
const statementEnds = new Set([';', '{', '}', ':']);

function opensBlock(before, last, inside) {
  if (last?.type === 'word' && blockAfter.has(last.value)) return before?.value !== '.';
  if (last?.type === 'word' && last.value === 'catch') return before?.value === '}';
  if (last?.value !== ')') return false;
  const [owner, keyword] = last.opener;
  if (keyword?.type !== 'word') return false;
  if (keyword.value === 'catch') return owner?.value === '}';
  if (keyword.value === 'await') return owner?.value === 'for';
  return blockAfterParens.has(keyword.value) && owner?.value !== '.' && inside !== 'object';
}

function startsStatement(last, inside) {
  if (!last) return true;
  if (!statementEnds.has(last.value)) return false;
  if (last.value === ':') return last.label;
  if (last.value === '}') return last.closes === 'statements';
  return inside !== 'object';
}

function braceKind(last, pending) {
  if (pending) return 'object';
  if (last.type === 'word') return objectAfter.has(last.value) ? 'object' : 'statements';
  if (last.type !== 'punct' || valueEnds.has(last.value) || last.value === '>') return 'statements';
  return 'object';
}

function countEmptyBlocks(text, jsx) {
  const opened = [];
  const braces = [];
  let before;
  let last;
  let named = false;
  let pending = false;
  let opening = false;
  let caseAt;
  let count = 0;
  readTokens(text, jsx, (token) => {
    if (opening && token.value === '}') count++;
    opening = false;
    if (token.type === 'comment') return;
    if (named && (token.type === 'word' || ['{', '<'].includes(token.value))) pending = true;
    named = false;
    const inside = braces.at(-1)?.kind;
    if (token.type === 'word') {
      token.start = before?.value !== '.' && startsStatement(last, inside);
      named = objectNext.has(token.value) && last?.value !== '.';
      if (token.value === 'case' && token.start) caseAt = opened.length;
    }
    if (token.value === ':') {
      token.label = (last?.type === 'word' && last.start) || caseAt === opened.length;
      if (token.label) caseAt = undefined;
    }
    if (token.value === '(' || token.value === '[') opened.push([before, last]);
    if (token.value === ')' || token.value === ']') token.opener = opened.pop() ?? [];
    if (token.value === '{') {
      const block = opensBlock(before, last, inside) || startsStatement(last, inside);
      braces.push({ kind: block ? 'statements' : braceKind(last, pending), declares: pending });
      pending = false;
      opening = block;
    }
    if (token.value === '}') {
      const brace = braces.pop();
      token.closes = brace?.declares ? 'statements' : brace?.kind;
    }
    [before, last] = [last, token];
  });
  return count;
}

const emptyBraces = /\{\s*\}/;
const countedTexts = new Map();

function emptyBlocks(text, path) {
  if (!emptyBraces.test(text)) return 0;
  const jsx = !plainScript.test(path);
  const key = `${jsx} ${createHash('sha256').update(text).digest('hex')}`;
  if (!countedTexts.has(key)) countedTexts.set(key, countEmptyBlocks(text, jsx));
  return countedTexts.get(key);
}

const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 8);

function checkParts(text, path) {
  if (path !== packageFile) return { [`file ${hashOf(text)}`]: 1 };
  return { [`lint script ${hashOf(JSON.parse(text || '{}').scripts?.lint ?? '')}`]: 1 };
}

export const rules = {
  'lint-off': {
    fix: 'Keep every Oxlint rule, category and plugin on in the root .oxlintrc.json and fix the code it reports. Do not lower a rule to a warning, remove the config, or add a second config, an extends entry, an ignore pattern or a .gitignore entry that hides a tracked file.',
    appliesTo: (path) => path === lintIgnore || anyLintConfig.test(path),
    count: lintSwitchedOff,
  },
  'lint-disable': {
    fix: 'Remove the comment that switches the check off and fix what the lint rule or the type checker reports.',
    appliesTo: (path) => codeFile.test(path),
    count: disabledChecks,
  },
  'empty-block': {
    fix: 'Do not leave a block empty. In an empty catch, handle the failure, return the fallback in the block, or let the error through. Remove any other empty block, or put its work in it.',
    appliesTo: (path) => codeFile.test(path),
    count: emptyBlocks,
  },
  effect: {
    fix: 'Do not add useEffect, useLayoutEffect or useInsertionEffect to a page or component, and do not call one under another name. Work the value out while rendering, or do the work in the event handler that causes it. Read server data with usePageData. For anything else, use a hook from src/web/hooks.',
    appliesTo: (path) => uiCode(path) && !effectHome(path),
    count: effects,
  },
  'effect-shared': {
    fix: 'Use an existing hook when one covers the case. A new effect in src/web/hooks or src/web/ui is for a shared hook or control, and a person reads it before it merges.',
    appliesTo: (path) => uiCode(path) && effectHome(path),
    count: effects,
  },
  timer: {
    fix: 'Do not add setTimeout or setInterval to web code, and do not call one under another name. A timer with no delay hides an ordering problem: run the work in the event handler, or after the promise that finishes first. Listen with subscribeAppEvents from src/web/lib/app-events.ts instead of polling, wait for typing with useDeferredValue, and time a visual change with CSS. A timer that has to exist goes in a hook in src/web/hooks, and a person reads it before it merges.',
    appliesTo: uiCode,
    count: timers,
  },
  defer: {
    fix: 'Do not add requestAnimationFrame, requestIdleCallback or queueMicrotask to web code, and do not call one under another name. Each can hide the same workaround as a zero-delay timer. Focus with autoFocus or a ref callback, measure with a ResizeObserver, and animate with CSS.',
    appliesTo: uiCode,
    count: deferrals,
  },
  request: {
    fix: 'Do not call api or post from lib/api directly in a page or component, with or without a type, and do not call one under another name. Read server data with usePageData(path, schema), and call apiChecked(path, schema, options) or postChecked(path, schema, body) from src/web/lib/api.ts for other requests. Keep the schema and its type in src/shared.',
    appliesTo: (path) =>
      path.startsWith('src/web/') && codeFile.test(path) && !within(path, requestHomes),
    count: directRequests,
  },
  check: {
    fix: 'Leave the checker, its workflow and the lint script in package.json as they are.',
    changed: true,
    appliesTo: (path) => path === packageFile || checkFiles.includes(path),
    count: checkParts,
  },
};

const rulesFor = (path) => Object.entries(rules).filter(([, rule]) => rule.appliesTo(path));

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const listed = (root, ...flags) =>
  git(root, 'ls-files', '-z', ...flags)
    .split('\0')
    .filter(Boolean);

function textOf(root, path) {
  const file = resolve(root, path);
  return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file, 'utf8') : null;
}

function keyed(path, counted) {
  if (typeof counted === 'number') return { [path]: counted };
  return Object.fromEntries(
    Object.entries(counted).map(([name, count]) => [`${path}#${name}`, count]),
  );
}

const pathOf = (key) => key.split('#')[0];

export function measure(root) {
  const counts = Object.fromEntries(Object.keys(rules).map((id) => [id, {}]));
  for (const path of new Set([...alwaysRead, ...listed(root, '-co', '--exclude-standard')])) {
    const text = rulesFor(path).length ? textOf(root, path) : null;
    if (text === null && !alwaysRead.includes(path)) continue;
    for (const [id, rule] of rulesFor(path)) {
      for (const [key, count] of Object.entries(keyed(path, rule.count(text ?? '', path))))
        if (count > 0) counts[id][key] = count;
    }
  }
  for (const path of listed(root, '-ci', '--exclude-standard'))
    if (codeFile.test(path)) counts['lint-off'][`${path}#gitignored`] = 1;
  return counts;
}

export function renamesIn(nameStatus) {
  const fields = nameStatus.split('\0').filter(Boolean);
  const renames = new Map();
  while (fields.length) {
    if (fields.shift().startsWith('R')) renames.set(...fields.splice(0, 2));
    else fields.shift();
  }
  return renames;
}

function followRenames(counts, renames) {
  const renamed = {};
  for (const [rule, entries] of Object.entries(counts)) {
    renamed[rule] = {};
    for (const [key, count] of Object.entries(entries)) {
      const path = pathOf(key);
      renamed[rule][`${renames.get(path) ?? path}${key.slice(path.length)}`] = count;
    }
  }
  return renamed;
}

export function countRises(base, head, renames = new Map()) {
  const before = followRenames(measure(base), renames);
  const after = measure(head);
  const rises = [];
  for (const rule of Object.keys(rules)) {
    for (const key of Object.keys(after[rule]).sort()) {
      const change = { rule, key, was: before[rule][key] ?? 0, now: after[rule][key] };
      if (change.now > change.was) rises.push(change);
    }
  }
  return rises;
}

export function acceptedReason(pull) {
  const labelled = (pull?.labels ?? []).some((label) => label.name === acceptLabel);
  const reason = reasonLine.exec(String(pull?.body ?? ''))?.groups.reason.trim();
  return labelled && reason ? reason : null;
}

function describe(rise) {
  if (rules[rise.rule].changed) {
    const path = pathOf(rise.key);
    const part = rise.key.slice(path.length + 1, rise.key.lastIndexOf(' '));
    return `${JSON.stringify(path)}: the ${part} changed`;
  }
  return `${JSON.stringify(rise.key)}: ${rise.now}, the base branch has ${rise.was}`;
}

export function report(rises, reason) {
  const lines = [];
  for (const [id, rule] of Object.entries(rules)) {
    const found = rises.filter((rise) => rise.rule === id);
    if (!found.length) continue;
    lines.push(`${id}: ${found.length} ${rule.changed ? 'changed' : 'above the base branch'}`);
    lines.push(...found.map((rise) => `  ${describe(rise)}`));
    if (!reason) lines.push(`  Fix: ${rule.fix}`);
  }
  lines.push(
    '',
    reason
      ? `Accepted with the ${acceptLabel} label. Reason: ${reason}`
      : `Fix these. Only a person accepts one: they add the ${acceptLabel} label, and the pull request description gets a line "Guardrail reason: <why>".`,
  );
  return lines.join('\n');
}

function risesSince(root, baseRevision) {
  const base = git(root, 'merge-base', baseRevision, 'HEAD').trim();
  const baseTree = mkdtempSync(join(tmpdir(), 'guardrails-'));
  git(root, 'worktree', 'add', '--quiet', '--detach', baseTree, base);
  try {
    const renames = renamesIn(
      git(root, 'diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', base),
    );
    return countRises(baseTree, root, renames);
  } finally {
    git(root, 'worktree', 'remove', '--force', baseTree);
  }
}

function main([baseRevision = 'origin/main']) {
  const root = git(process.cwd(), 'rev-parse', '--show-toplevel').trim();
  const rises = risesSince(root, baseRevision);
  if (!rises.length) {
    console.log('No count is above the base branch.');
    return 0;
  }
  const event = process.env.GITHUB_EVENT_PATH
    ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    : {};
  const reason = acceptedReason(event.pull_request);
  const text = report(rises, reason);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\`\`\`\n${text.replaceAll('`', "'")}\n\`\`\`\n`,
    );
  return reason ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename))
  process.exitCode = main(process.argv.slice(2));
