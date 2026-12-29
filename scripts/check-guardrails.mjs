import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const repository = resolve(import.meta.dirname, '..');
const baselineFile = 'scripts/guardrails-baseline.json';
const code = /\.[cm]?[jt]sx?$/;
const linted = (path) =>
  (code.test(path) || path.endsWith('.astro')) && !path.startsWith('src/web/lib/clay/');
const off = (value) => value === 'off' || (Array.isArray(value) && value[0] === 'off');
const commentFree = ['docs/src/scripts/nod-avatars/', 'src/web/lib/clay/'];
const toolDirective = /^\/\/\/\s*<reference\s/;
const regexAfter = new Set([...'(,=:[!&|?{};+-*%>~^']);
const regexAfterWord =
  /(?:^|[^\w$.])(?:return|typeof|case|do|else|in|of|void|delete|throw|new|yield|await)$/;

function scan(text) {
  const found = [];
  const strings = [];
  const templates = [];
  let depth = 0;
  let last = '';
  let index = text.startsWith('#!') ? Math.max(text.indexOf('\n'), 0) : 0;
  const lineEnd = (from) => {
    const end = text.indexOf('\n', from);
    return end < 0 ? text.length : end;
  };
  const template = () => {
    const start = index;
    let end = text.length;
    while (index < text.length) {
      const char = text[index];
      if (char === '\\') index += 2;
      else if (char === '`') {
        index += 1;
        end = index;
        last = char;
        break;
      } else if (char === '$' && text[index + 1] === '{') {
        end = index + 1;
        index += 2;
        templates.push(depth);
        depth = 0;
        last = '{';
        break;
      } else index += 1;
    }
    strings.push([start, end]);
  };
  const quoted = (quote) => {
    const start = index;
    index += 1;
    while (index < text.length && text[index] !== quote && text[index] !== '\n')
      index += text[index] === '\\' ? 2 : 1;
    index += 1;
    last = quote;
    strings.push([start, index]);
  };
  const regex = () => {
    let cursor = index + 1;
    let inClass = false;
    while (cursor < text.length && text[cursor] !== '\n') {
      const char = text[cursor];
      if (char === '\\') cursor += 1;
      else if (char === '[') inClass = true;
      else if (char === ']') inClass = false;
      else if (char === '/' && !inClass) {
        strings.push([index, cursor + 1]);
        index = cursor + 1;
        last = 'r';
        return;
      }
      cursor += 1;
    }
    index += 1;
    last = '/';
  };
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '/' && next === '/' && text[index - 1] !== ':') {
      const end = lineEnd(index);
      if (!toolDirective.test(text.slice(index, end))) found.push([index, end]);
      index = end;
    } else if (char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 ? text.length : close + 2;
      found.push([index, end]);
      index = end;
    } else if (char === "'" || char === '"') quoted(char);
    else if (char === '`') {
      index += 1;
      template();
    } else if (char === '}' && depth === 0 && templates.length) {
      depth = templates.pop();
      index += 1;
      template();
    } else if (
      char === '/' &&
      next !== '>' &&
      (last === '' ||
        regexAfter.has(last) ||
        regexAfterWord.test(text.slice(Math.max(0, index - 12), index).trimEnd()))
    )
      regex();
    else {
      if (char === '{') depth += 1;
      else if (char === '}') depth = Math.max(0, depth - 1);
      if (char.trim()) last = char;
      index += 1;
    }
  }
  return { comments: found, strings };
}

export const findComments = (text) => scan(text).comments;

function without(text, ranges) {
  let kept = '';
  let from = 0;
  for (const [start, end] of ranges) {
    kept += text.slice(from, start);
    from = end;
  }
  return kept + text.slice(from);
}

const withoutComments = (text) => without(text, findComments(text));

function codeOnly(text) {
  const { comments, strings } = scan(text);
  return without(
    text,
    [...comments, ...strings].sort(([left], [right]) => left - right),
  );
}

const effectHomes = ['src/web/hooks/', 'src/web/ui/'];
const effectHome = (path) => effectHomes.some((folder) => path.startsWith(folder));
const webCode = (path) => path.startsWith('src/web/') && code.test(path);
const effect = /(?<![\w$])use(?:Layout)?Effect\s*(?:\(|as\s)/g;
const countEffects = ({ text }) => codeOnly(text).match(effect)?.length ?? 0;

const countedLintRules = {
  'effect-set-state': 'react/set-state-in-effect',
  'effect-deps': 'react/exhaustive-deps',
  'nested-ternary': 'no-nested-ternary',
};
const lintRuleName = (rule) => rule.slice(rule.lastIndexOf('/') + 1);
const lintCommand = (rule, where) => `pnpm exec oxlint -A all -D ${rule} ${where}`;
const countedLintIn = new WeakMap();

function countedLint(tree) {
  if (!countedLintIn.has(tree)) {
    const rules = Object.values(countedLintRules);
    const names = rules.map(lintRuleName);
    const result = spawnSync(
      process.execPath,
      [
        resolve(repository, 'node_modules/oxlint/bin/oxlint'),
        '--react-plugin',
        '-A',
        'all',
        ...rules.flatMap((rule) => ['-D', rule]),
        '--format',
        'json',
      ],
      { cwd: tree.root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    if (result.error || !result.stdout.trimStart().startsWith('{'))
      throw new Error(
        `Oxlint could not count ${rules.join(', ')} (exit ${result.status}): ${result.error?.message ?? result.stderr.trim()}`,
      );
    const found = Object.fromEntries(names.map((name) => [name, {}]));
    for (const { code = '', filename = '' } of JSON.parse(result.stdout).diagnostics) {
      const counts = found[/\(([\w-]+)\)$/.exec(code)?.[1]];
      const path = filename.replaceAll('\\', '/');
      if (counts) counts[path] = (counts[path] ?? 0) + 1;
    }
    countedLintIn.set(tree, found);
  }
  return countedLintIn.get(tree);
}

const countLint =
  (id) =>
  ({ path, tree }) =>
    countedLint(tree)[lintRuleName(countedLintRules[id])][path] ?? 0;

const testCode = (path) => /(?:^|\/)tests?\//.test(path) || /\.test\.[cm]?[jt]sx?$/.test(path);
const timerCall = /(?:(?<![\w$.])|(?<=(?:window|globalThis|self)\.))set(?:Timeout|Interval)\s*\(/g;
const deferCall = /(?<![\w$])(?:requestAnimationFrame|requestIdleCallback|queueMicrotask)\s*\(/g;
const count = (text, pattern) => text.match(pattern)?.length ?? 0;

function callArguments(text, from) {
  const parts = [];
  let depth = 0;
  let start = from;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) {
      if (depth === 0)
        return [...parts, text.slice(start, index)].map((part) => part.trim()).filter(Boolean);
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  return [];
}

function countInstantTimers({ path, text }) {
  const source = code.test(path) ? codeOnly(text) : text;
  let found = 0;
  for (const match of source.matchAll(timerCall)) {
    const [first, delay = /^[\d._]+$/.test(first ?? '') ? first : '0'] = callArguments(
      source,
      match.index + match[0].length,
    );
    if (first && /^[01]$/.test(delay)) found += 1;
  }
  return found;
}

const functionLimit = 200;
const fileLimit = 1000;
const kind = ts.SyntaxKind;
const functionKinds = new Set([
  kind.FunctionDeclaration,
  kind.FunctionExpression,
  kind.ArrowFunction,
  kind.MethodDeclaration,
  kind.Constructor,
  kind.GetAccessor,
  kind.SetAccessor,
]);
const namingKinds = new Set([
  ...functionKinds,
  kind.ClassDeclaration,
  kind.ClassExpression,
  kind.VariableDeclaration,
  kind.PropertyAssignment,
  kind.PropertyDeclaration,
]);
const branchKinds = new Set([
  kind.IfStatement,
  kind.ConditionalExpression,
  kind.ForStatement,
  kind.ForInStatement,
  kind.ForOfStatement,
  kind.WhileStatement,
  kind.DoStatement,
  kind.CaseClause,
  kind.CatchClause,
]);
const branchOperators = new Set([
  kind.AmpersandAmpersandToken,
  kind.BarBarToken,
  kind.QuestionQuestionToken,
  kind.AmpersandAmpersandEqualsToken,
  kind.BarBarEqualsToken,
  kind.QuestionQuestionEqualsToken,
]);

function chain(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (node.kind === kind.ThisKeyword) return 'this';
  if (ts.isPropertyAccessExpression(node)) return `${chain(node.expression)}.${node.name.text}`;
  if (ts.isCallExpression(node)) return `${chain(node.expression)}()`;
  return '';
}

function receiver(node, parent) {
  if (ts.isCallExpression(parent) && parent.expression !== node)
    return `${chain(parent.expression)}()`;
  if (
    ts.isBinaryExpression(parent) &&
    parent.right === node &&
    parent.operatorToken.kind === kind.EqualsToken
  )
    return chain(parent.left);
  return '';
}

function findFunctions({ path, text }) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false);
  const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line;
  const found = [];
  const visit = (node, parent, outer, owner) => {
    let names = outer;
    let current = owner;
    const isFunction = functionKinds.has(node.kind) && node.body;
    const assigned = parent && namingKinds.has(parent.kind) && parent.initializer === node;
    const own = node.kind === kind.Constructor ? 'constructor' : node.name?.text;
    const label = namingKinds.has(node.kind) && own ? own : '';
    if (label && label !== outer.at(-1)) names = [...outer, label];
    else if (isFunction && !label && !(assigned && parent.name.text))
      names = [...outer, receiver(node, parent) || '(anonymous)'];
    if (isFunction) {
      const start = lineOf(node.getStart(source));
      current = { name: names.join('.'), lines: lineOf(node.end) - start + 1, complexity: 1 };
      found.push(current);
    } else if (
      current &&
      (branchKinds.has(node.kind) ||
        (ts.isBinaryExpression(node) && branchOperators.has(node.operatorToken.kind)))
    )
      current.complexity += 1;
    ts.forEachChild(node, (child) => visit(child, node, names, current));
  };
  visit(source, undefined, [], undefined);
  return found;
}

function byName(functions, field) {
  const seen = {};
  const named = {};
  for (const item of functions.toSorted((left, right) => right[field] - left[field])) {
    seen[item.name] = (seen[item.name] ?? 0) + 1;
    named[seen[item.name] > 1 ? `${item.name} (${seen[item.name]})` : item.name] = item[field];
  }
  return named;
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const sizes = (values) => `${values.length}, longest ${Math.max(...values)}`;
const sized = (path) => linted(path) && !testCode(path);

const emptyCatch = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
const exemption = new RegExp(
  `(?:${['oxlint', 'eslint'].join('|')})-disable|@ts-(?:ignore|expect-error|nocheck)`,
  'g',
);

const styled = (path) => /\.(?:css|astro)$/.test(path) && !testCode(path);
const suppliedProperties = ['--sl-', '--__sl-', '--shiki-', '--available-', '--anchor-'];
const propertyRead = /var\(\s*(--[\w-]+)\s*\)/g;
const propertySet =
  /(?<![\w-])(--[a-zA-Z][\w-]*)\s*:|['"`](--[a-zA-Z][\w-]*)['"`]|@property\s+(--[\w-]+)/g;
const definedIn = new WeakMap();

function definedProperties(tree) {
  if (!definedIn.has(tree)) {
    const names = new Set();
    for (const path of tree.paths)
      if ((styled(path) || code.test(path) || path.endsWith('.html')) && !testCode(path))
        for (const [, declared, quoted, registered] of tree.read(path).matchAll(propertySet))
          names.add(declared ?? quoted ?? registered);
    definedIn.set(tree, names);
  }
  return definedIn.get(tree);
}

function countUndefinedProperties({ text, tree }) {
  const defined = definedProperties(tree);
  const found = {};
  for (const [, name] of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(propertyRead))
    if (!defined.has(name) && !suppliedProperties.some((prefix) => name.startsWith(prefix)))
      found[name] = (found[name] ?? 0) + 1;
  return found;
}

const ruleTable = 'docs/src/content/docs/contribute/checks-and-tests.md';
const plain = (text) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .trim();

function agentRules(text) {
  const found = [];
  let section = false;
  let owned = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      section = true;
      owned = false;
    } else if (section && line.startsWith('- ')) {
      if (!owned) found.push(plain(line.slice(2)));
    } else if (section && /^[^\s#]/.test(line)) {
      found.push(plain(line));
      owned = line.trimEnd().endsWith(':');
    }
  }
  return found;
}

function tableRows(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^\|\s*Rule in `AGENTS\.md`\s*\|/.test(line));
  const rows = [];
  for (const line of start < 0 ? [] : lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const [rule = '', check = ''] = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    rows.push({ rule: plain(rule), check });
  }
  return rows;
}

function countTableGaps({ text, tree }) {
  const listed = agentRules(text);
  const rows = tableRows(tree.read(ruleTable));
  const ids = new Set(
    [...tree.read('scripts/check-guardrails.mjs').matchAll(/\bid: '([\w-]+)'/g)].map(
      ([, id]) => id,
    ),
  );
  const covers = (row, rule) => row.rule !== '' && rule.startsWith(row.rule);
  const gaps = listed.length && rows.length ? [] : ['no rules or no table found'];
  for (const rule of listed) {
    const found = rows.filter((row) => covers(row, rule)).length;
    if (found !== 1) gaps.push(`${found} rows for the rule: ${rule.slice(0, 60)}`);
  }
  for (const row of rows) {
    if (!listed.some((rule) => covers(row, rule))) gaps.push(`no rule for the row: ${row.rule}`);
    const named = [...row.check.matchAll(/`([^`]+)`/g)].map(([, name]) => name);
    if (!named.length && !/^prose only\b/i.test(row.check))
      gaps.push(`no check named in the row: ${row.rule}`);
    for (const name of named) {
      const file = /[/.]/.test(name);
      if (!(file ? tree.has(name) : ids.has(name)))
        gaps.push(`no ${file ? 'file' : 'guardrail rule'} ${name} for the row: ${row.rule}`);
    }
  }
  return Object.fromEntries(gaps.map((gap) => [gap, 1]));
}

export const rules = [
  {
    id: 'lint-off',
    fix: 'Keep the Oxlint rule on and fix the code. A strict rule with old violations goes into scripts/check-guardrails.mjs, where its count can only fall.',
    files: (path) => path === '.oxlintrc.json',
    measure({ text }) {
      const config = JSON.parse(text);
      const named = (entries, prefix) =>
        Object.entries(entries ?? {})
          .filter(([, value]) => off(value))
          .map(([name]) => [`${prefix}${name}`, 1]);
      return Object.fromEntries([
        ...named(config.rules, ''),
        ...(config.overrides ?? []).flatMap((entry) =>
          named(entry.rules, `${(entry.files ?? []).join(',')}:`),
        ),
        ...(config.ignorePatterns ?? []).map((pattern) => [`ignore:${pattern}`, 1]),
      ]);
    },
  },
  {
    id: 'lint-disable',
    fix: 'Remove the disable comment and fix what the lint rule or the type checker reports.',
    files: (path) => code.test(path),
    measure: ({ text }) => text.match(exemption)?.length ?? 0,
  },
  {
    id: 'empty-catch',
    fix: 'Do not swallow the error. Catch only the failure you expect and put its outcome in the block: return the fallback value, record the bounded reason, or throw an error that keeps the cause. Let every other error propagate.',
    files: (path) => linted(path),
    measure: ({ path, text }) =>
      (code.test(path) ? withoutComments(text) : text).match(emptyCatch)?.length ?? 0,
  },
  {
    id: 'comment',
    fix: 'Delete the comment and say it in the code: a clearer name, a smaller function, or a test that shows the case. Explanations for people go in docs/ or the pull request description. A comment does not make an empty catch block acceptable.',
    files: (path) => code.test(path) && !commentFree.some((folder) => path.startsWith(folder)),
    measure: ({ text }) => findComments(text).length,
  },
  {
    id: 'effect',
    fix: 'Do not call useEffect or useLayoutEffect in a page or component, and do not rename the import. Read server data with usePageData(path). Take shared state from the hook that owns it in src/web/hooks: useAppState, useSession, useModels, useChannelSettings, usePresentations, useBrowserState, useBrowserTimeZone, useHistoryEntry or usePhone. Compute a value from props or state while rendering, and do the work that follows a click in its event handler. When none of these fits, add a named hook in src/web/hooks that owns the effect and its cleanup, and call that hook here.',
    files: (path) => webCode(path) && !effectHome(path),
    measure: countEffects,
  },
  {
    id: 'effect-set-state',
    fix: `Do not call a state setter directly in an effect: the component renders twice and the copy can go stale. Derive the value from props or state while rendering, pass the first value to useState, or set the state in the event handler that caused the change. To start again when an identity changes, give the component a key. When the effect follows something outside React, move it into a named hook in src/web/hooks that sets state from the subscription callback. Oxlint's react/set-state-in-effect counts these; see each line with: ${lintCommand('react/set-state-in-effect', 'src/web')}`,
    files: (path) => webCode(path) && linted(path),
    measure: countLint('effect-set-state'),
  },
  {
    id: 'effect-deps',
    fix: `List every prop, state value and function the effect, memo or callback reads in its dependency array, and do not leave one out to stop a re-run. When the full list runs too often, fix the cause: declare the function inside the effect, compute the value while rendering, or move the effect into a shared hook in src/web/hooks, such as useWindowEvent, useFocusWhen, useTimeout or useResizeObserver, which keeps the latest callback itself. Oxlint's react/exhaustive-deps counts these; see each line with: ${lintCommand('react/exhaustive-deps', 'src/web')}`,
    files: (path) => webCode(path) && linted(path),
    measure: countLint('effect-deps'),
  },
  {
    id: 'nested-ternary',
    fix: `Do not put a ternary inside another ternary: the reader has to hold every branch at once. Name the choice instead: a small function with one early return per case, a lookup object keyed by the value, or if and else before the expression. In JSX, compute the value above the return or render a small component. Do not swap the nest for a chain of && and ||. Oxlint's no-nested-ternary counts every ternary in a nest, the outer one and each one inside it; see each line with: ${lintCommand('no-nested-ternary', '<file>')}`,
    files: linted,
    measure: countLint('nested-ternary'),
  },
  {
    id: 'timer-instant',
    fix: 'A timer with no delay, or with 0 or 1 ms, hides an ordering problem, and the next change copies it. Run the work where its cause is known: in the event handler, in the effect of the hook that owns the element, or after awaiting the promise that finishes first. Pass a value to the page that renders next through state, as setBotFocus does in src/web/workspace.tsx, instead of sending an event one tick later. Focus with autoFocus or a ref callback. Do not swap the timer for queueMicrotask, requestAnimationFrame or a longer delay.',
    files: (path) => linted(path) && !testCode(path),
    measure: countInstantTimers,
  },
  {
    id: 'timer',
    fix: 'Do not add setTimeout or setInterval to web code. Read server data with usePageData(path) and call its refresh, and listen with subscribeAppEvents from src/web/lib/app-events.ts instead of polling. Use the hook that already waits for the service: useBrowserState, useChannelSettings, useModels or useAppSignIn. Wait for typing with useDeferredValue, as src/web/pages/vault.tsx does. Time a visual change with a CSS transition or animation. When none of these fits, put the timer in a named hook in src/web/hooks that clears it in its cleanup, and call that hook here. Timers in src/web/hooks are not counted; a person reads each new hook effect there.',
    files: (path) => webCode(path) && linted(path) && !path.startsWith('src/web/hooks/'),
    measure: ({ text }) => count(codeOnly(text), timerCall),
  },
  {
    id: 'defer',
    fix: 'Do not add requestAnimationFrame, requestIdleCallback or queueMicrotask to web code: each can hide the same workaround as a zero-delay timer. Focus with autoFocus or a ref callback. Measure after layout with useLayoutEffect or a ResizeObserver in a hook in src/web/hooks. Animate with CSS. Open a task or schedule from another page with openWork from src/web/lib/open-work.ts. When none of these fits, put the call in a named hook in src/web/hooks that cancels it in its cleanup; a person with write access accepts the new count.',
    files: (path) => webCode(path) && linted(path),
    measure: ({ text }) => count(codeOnly(text), deferCall),
  },
  {
    id: 'api-direct',
    fix: 'Do not call api() from a page, feature or component: nothing checks what the server returned. Read with usePageData(path, schema) from src/web/hooks/use-page-data.ts and write with apiWrite(path, schema, { method, body }) from src/web/lib/api.ts. Both fail with the endpoint and the field that did not match. Put the schema and the type inferred from it in src/shared.',
    files: (path) =>
      webCode(path) &&
      !['src/web/lib/', 'src/web/hooks/'].some((folder) => path.startsWith(folder)),
    measure: ({ text }) => count(codeOnly(text), /(?<![\w$.])api\s*(?:<|\()/g),
  },
  {
    id: 'unchecked-read',
    fix: 'Do not call usePageData(path) without a schema: the type argument is a claim nothing checks. Pass a zod schema as the second argument, usePageData(path, schema), and take the type from it with z.infer. Put the schema in src/shared beside the types for that area, as src/shared/preferences.ts does, and read the route handler in src/server to mark each field the server can send as null or leave out. A response that does not match then fails with the endpoint and the field named.',
    files: webCode,
    measure({ text }) {
      const source = codeOnly(text);
      let unchecked = 0;
      for (const call of source.matchAll(/(?<![\w$.])usePageData\s*(?:<[^]*?>)?\s*\(/g)) {
        let depth = 1;
        let comma = false;
        let schema = false;
        for (let at = call.index + call[0].length; depth > 0 && at < source.length; at++) {
          const char = source[at];
          if (')]}'.includes(char)) depth--;
          else if (comma && /\S/.test(char)) schema = true;
          if ('([{'.includes(char)) depth++;
          else if (char === ',' && depth === 1) comma = true;
        }
        if (!schema) unchecked++;
      }
      return unchecked;
    },
  },
  {
    id: 'function-lines',
    fix: `Keep a function to ${functionLimit} lines, counted from its first line to its last, and do not add lines to one that is already longer. Split it instead: move a step that has its own inputs and result into a named function, in the same file or a new one, and call it here. In a create* factory, move a group of related inner functions into its own factory and pass in what they share. In a React component, move a section of the markup into its own component and a group of state and handlers into a hook in src/web/hooks. Deleting blank lines or joining statements to make room is not a fix. The name after # is the path to the function: the functions, variables and properties around it, call() for a callback passed to that call, and (anonymous) for any other function without a name.`,
    files: (path) => code.test(path) && sized(path),
    measure: (file) =>
      byName(
        findFunctions(file).filter((item) => item.lines > functionLimit),
        'lines',
      ),
    summary: sizes,
  },
  {
    id: 'file-lines',
    fix: `Keep a file to ${fileLimit.toLocaleString('en-US')} lines, counted as wc -l counts them, and do not add lines to one that is already longer. Split it instead: move a group of functions, types or components that belong together into a new file beside this one, named for what it holds, and import it here. In a stylesheet, move the rules for one component or page into their own file and import it where that component or page loads. When a file at its limit must grow, move code out of it in the same change. Deleting blank lines or joining statements to make room is not a fix.`,
    files: (path) => sized(path) || styled(path),
    measure({ text }) {
      const lines = count(text, /\n/g);
      return lines > fileLimit ? lines : 0;
    },
    summary: sizes,
  },
  {
    id: 'rule-table',
    fix: 'Every rule in AGENTS.md has one row in the table under "Find the check behind each rule" in docs/src/content/docs/contribute/checks-and-tests.md, and every row has one rule. Start the row with the opening words of the rule. In the second column put, in backticks, what fails when the rule is broken: a guardrail rule id from scripts/check-guardrails.mjs, or the path of a script, workflow or test file you have opened and read. When nothing fails, write "Prose only". Delete the row of a rule that is gone, and correct a row that names an id or a file that no longer exists.',
    files: (path) => path === 'AGENTS.md',
    measure: countTableGaps,
  },
  {
    id: 'css-var',
    fix: 'The style reads var(--name) and nothing in the repository sets --name, so the browser drops the declaration without an error. Use a custom property that exists: the app declares its tokens in src/web/theme.css and the docs site in docs/src/styles/theme.css. Declare a new one there before you read it. When a parent sets the property only sometimes, give a fallback: var(--name, value). A name that a library sets at run time gets its prefix in suppliedProperties in scripts/check-guardrails.mjs.',
    files: styled,
    measure: countUndefinedProperties,
  },
];

export const reviewRules = [
  {
    id: 'effect-home',
    fix: 'An effect may live in src/web/hooks or src/web/ui, and a person with write access reads each new one before it merges. Use an existing hook when one covers the case. Keep one purpose per hook, return a cleanup for every listener, subscription and timer, and list every dependency.',
    files: (path) => webCode(path) && effectHome(path),
    measure: countEffects,
  },
];

export const trackedRules = [
  {
    id: 'complexity',
    files: (path) => code.test(path) && sized(path),
    measure: (file) => byName(findFunctions(file), 'complexity'),
    summary: (values) =>
      `${sum(values)} in ${values.length} functions, highest ${Math.max(...values)}`,
  },
];

function listFiles(root) {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((path) => path && existsSync(resolve(root, path)));
}

export function measure(root = repository, ruleList = rules) {
  const counts = Object.fromEntries(ruleList.map((rule) => [rule.id, {}]));
  const has = (path) => existsSync(resolve(root, path));
  const read = (path) => (has(path) ? readFileSync(resolve(root, path), 'utf8') : '');
  const paths = listFiles(root);
  const tree = { root, paths, has, read };
  for (const path of paths) {
    const active = ruleList.filter((rule) => rule.files(path));
    if (!active.length) continue;
    const text = readFileSync(resolve(root, path), 'utf8');
    for (const rule of active) {
      const found = rule.measure({ path, text, tree });
      const entries = typeof found === 'number' ? [['', found]] : Object.entries(found);
      for (const [name, value] of entries)
        if (value > 0) counts[rule.id][name ? `${path}#${name}` : path] = value;
    }
  }
  return counts;
}

const pathOf = (key) => key.split('#')[0];

export function compare(baseline, current, renames = new Map(), changed = []) {
  const rises = [];
  const drops = [];
  const totals = [];
  const touched = new Set(changed);
  for (const rule of new Set([...Object.keys(baseline), ...Object.keys(current)])) {
    const allowed = {};
    for (const [key, value] of Object.entries(baseline[rule] ?? {})) {
      const path = pathOf(key);
      const moved = renames.has(path) ? renames.get(path) + key.slice(path.length) : key;
      allowed[moved] = (allowed[moved] ?? 0) + value;
    }
    const now = current[rule] ?? {};
    const entries = [...new Set([...Object.keys(allowed), ...Object.keys(now)])]
      .sort()
      .map((key) => ({ rule, key, was: allowed[key] ?? 0, now: now[key] ?? 0 }));
    const pool = entries.filter((entry) => touched.has(pathOf(entry.key)));
    const was = sum(pool.map((entry) => entry.was));
    const total = sum(pool.map((entry) => entry.now));
    const carried = total <= was;
    if (!carried)
      totals.push({ rule, was, now: total, held: pool.filter((entry) => entry.now < entry.was) });
    for (const entry of entries) {
      if (entry.now > entry.was && !(carried && pool.includes(entry))) rises.push(entry);
      else if (entry.now !== entry.was) drops.push(entry);
    }
  }
  return { rises, drops, totals };
}

export function parseRenames(output) {
  const renames = new Map();
  const changed = [];
  const fields = output.split('\0').filter(Boolean);
  for (let index = 0; index < fields.length; index += 2) {
    const status = fields[index];
    if (/^[RC]/.test(status)) {
      if (status.startsWith('R')) {
        renames.set(fields[index + 1], fields[index + 2]);
        changed.push(fields[index + 1]);
      }
      changed.push(fields[index + 2]);
      index += 1;
    } else changed.push(fields[index + 1]);
  }
  return { renames, changed };
}

function localChanges(root, baseline, current) {
  let renames = new Map();
  let changed = [];
  try {
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    ({ renames, changed } = parseRenames(
      git('diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', 'HEAD'),
    ));
    changed.push(...git('ls-files', '-o', '--exclude-standard', '-z').split('\0').filter(Boolean));
  } catch {
    renames = new Map();
    changed = [];
  }
  const known = new Set(
    Object.values(baseline).flatMap((entries) => Object.keys(entries).map(pathOf)),
  );
  const fresh = [
    ...new Set(Object.values(current).flatMap((entries) => Object.keys(entries).map(pathOf))),
  ].filter((path) => !known.has(path));
  for (const path of known) {
    if (renames.has(path) || existsSync(resolve(root, path))) continue;
    const matches = fresh.filter((candidate) => basename(candidate) === basename(path));
    if (matches.length === 1) renames.set(path, matches[0]);
  }
  return { renames, changed };
}

export function layerOf(key) {
  const folders = pathOf(key).split('/').slice(0, -1);
  return folders.slice(0, folders[0] === 'src' && folders[1] === 'web' ? 3 : 2).join('/') || '.';
}

function describe(rises, ruleList, totals = []) {
  const lines = [];
  for (const rule of new Set(rises.map((rise) => rise.rule))) {
    const found = rises.filter((rise) => rise.rule === rule);
    lines.push(`${rule}: ${found.length} above the baseline`);
    const total = totals.find((item) => item.rule === rule);
    if (total)
      lines.push(
        `  The files in this change hold ${total.now} in total, the baseline allows them ${total.was}.`,
      );
    for (const rise of found)
      lines.push(`  ${rise.key}: ${rise.now}, the baseline allows ${rise.was}`);
    const fix = ruleList.find((item) => item.id === rule)?.fix;
    if (fix) lines.push(`  Fix: ${fix}`);
  }
  return lines;
}

function serialize(baseline) {
  const sorted = {};
  for (const rule of Object.keys(baseline).sort())
    sorted[rule] = Object.fromEntries(
      Object.entries(baseline[rule]).sort(([left], [right]) => (left < right ? -1 : 1)),
    );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

function run(args) {
  const reported = args.includes('--report') ? [...rules, ...reviewRules, ...trackedRules] : rules;
  const current = measure(repository, reported);
  if (args.includes('--json')) {
    console.log(JSON.stringify(current));
    return 0;
  }
  if (args.includes('--report')) {
    for (const rule of reported) {
      const layers = {};
      for (const [key, value] of Object.entries(current[rule.id]))
        (layers[layerOf(key)] ??= []).push(value);
      console.log(rule.id);
      for (const layer of Object.keys(layers).sort())
        console.log(`  ${layer}: ${(rule.summary ?? sum)(layers[layer])}`);
    }
    return 0;
  }
  const path = resolve(repository, baselineFile);
  const baseline = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const { renames, changed } = localChanges(repository, baseline, current);
  const { rises, drops, totals } = compare(baseline, current, renames, changed);
  if (args.includes('--update')) {
    const raised = new Set(
      args.filter((arg) => arg.startsWith('--raise=')).flatMap((arg) => arg.slice(8).split(',')),
    );
    const blocked = rises.filter((rise) => !raised.has(rise.rule));
    const held = totals.filter((total) => !raised.has(total.rule)).flatMap((total) => total.held);
    const next = structuredClone(current);
    for (const entry of [...blocked, ...held]) {
      if (entry.was > 0) next[entry.rule][entry.key] = entry.was;
      else delete next[entry.rule][entry.key];
    }
    writeFileSync(path, serialize(next));
    if (!blocked.length) return 0;
    console.error(describe(blocked, rules, totals).join('\n'));
    console.error(
      '\nThe baseline only goes down. A person who accepts a rise runs this with --raise=<rule>.',
    );
    return 1;
  }
  if (rises.length) {
    console.error(describe(rises, rules, totals).join('\n'));
    console.error(
      '\nFix these. Only a person with write access can accept a rise, with a /bypass comment on the pull request.',
    );
  }
  if (drops.length)
    console.error(
      `${drops.length} baseline ${drops.length === 1 ? 'entry is' : 'entries are'} lower now or moved within this change. Run pnpm run lint:baseline and commit ${baselineFile}.`,
    );
  if (rises.length || drops.length) return 1;
  console.log('Guardrail baseline checks passed.');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = run(process.argv.slice(2));
