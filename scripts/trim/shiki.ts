import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toRegExpDetails } from 'oniguruma-to-es';
import type { Trim } from './index.ts';

type Json = Record<string, any>;

const version = '4.5.0';
const packages = join(import.meta.dirname, '../../node_modules/@shikijs');
const engineRules = {
  global: true,
  hasIndices: true,
  target: 'ES2018',
  rules: {
    allowOrphanBackrefs: true,
    asciiWordBoundaries: true,
    captureGroup: true,
    recursionLimit: 5,
    singleline: true,
  },
} as const;

const embedded: Record<string, Record<string, RegExp>> = {
  cpp: { 'cpp-macro': /#/, regexp: /R"/, glsl: /R"/ },
  graphql: { javascript: /\$\{/, typescript: /\$\{/, jsx: /\$\{/, tsx: /\$\{/ },
  haml: { javascript: /script/, css: /css|style/ },
  html: { javascript: /<script|\bon\w+\s*=/i, css: /<style/i },
  php: {
    html: /<<<.*HTML/,
    xml: /<<<.*XML/,
    sql: /["']\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE|REPLACE|ALTER|AND|WITH)|<<<.*[DS]QL/,
    javascript: /<<<.*J/,
    json: /<<<.*JSON/,
    css: /<<<.*CSS/,
  },
  ruby: {
    html: /<\?xml|<html|!DOCTYPE|<<.*HTML/i,
    haml: /<<.*HAML/,
    xml: /<<.*XML/,
    sql: /<<.*SQL/,
    graphql: /<<.*G(?:RAPHQL|QL)/,
    css: /<<.*CSS/,
    cpp: /<<.*CPP/,
    c: /<<.*C/,
    javascript: /<<.*J/,
    shellscript: /<<.*SH/,
    lua: /<<.*LUA/,
    yaml: /<<.*YA?ML/,
  },
  xml: { java: /<%/ },
};

const similar: Record<string, string> = {
  javascript: 'tsx',
  jsx: 'tsx',
  typescript: 'tsx',
  'cpp-macro': 'cpp',
};

function read(path: string) {
  const code = readFileSync(join(packages, path), 'utf8');
  const [, before, text, after] = /^([^]*)Object\.freeze\(JSON\.parse\((".*")\)\)([^]*)$/.exec(
    code,
  )!;
  return { before, value: JSON.parse(JSON.parse(text)) as Json, after };
}

const selectors = new Set(
  ['light', 'dark']
    .flatMap((theme) => read(`themes/dist/github-${theme}-default.mjs`).value.tokenColors)
    .flatMap(({ scope }) => scope)
    .flatMap((scope) => scope.split(' ')),
);
const injected = Object.keys(read('langs/dist/html.mjs').value.injections).flatMap(
  (selector) => selector.match(/[\w.:*]{2,}/g) ?? [],
);
for (const selector of injected) selectors.add(selector);

const tokenType = (scope: string) =>
  /\b(?:comment|string|regex|meta\.embedded)\b/.exec(scope)?.[0] ?? '';

function shortScope(scope: string) {
  if (scope.includes('$')) return scope;
  const parts = scope.split('.');
  while (parts.length && !selectors.has(parts.join('.'))) parts.pop();
  const short = parts.join('.');
  const type = tokenType(scope);
  return type === tokenType(short) ? short : `${short || 'x'}.${type}`;
}

function convert(pattern: string, ending: boolean) {
  const unknown = new Error(`cannot convert ${pattern}`);
  const source = pattern.replace(/\\([^])/g, (text, char) =>
    char === 'z' ? '$(?!\\n)(?<!\\n)' : text,
  );
  const references: string[] = [];
  let template = source;
  if (ending)
    template = source.replace(/\\(\d+)/g, (_, reference) => {
      if (!references.includes(reference)) references.push(reference);
      return String.fromCharCode(0xe000 + references.indexOf(reference));
    });
  const escapes = new Set(template.match(/\\[^]/g));
  const anchors = ['A', 'G'].filter((anchor) => escapes.has('\\' + anchor));
  const variants = Array.from({ length: 2 ** anchors.length }, (_, variant) => {
    const allowed = anchors.filter((_, index) => (variant >> (anchors.length - 1 - index)) & 1);
    const details = toRegExpDetails(
      template.replace(/\\([^])/g, (text, char) =>
        anchors.includes(char) && !allowed.includes(char) ? '\\\uFFFF' : text,
      ),
      engineRules,
    );
    if (references.length && /^\(\?i\)(?!.*\(\?[a-z]*-?[a-z]*[):])/.test(template))
      details.flags = 'dgiu';
    else if (references.length && /\(\?[a-z]*-?i/.test(template)) throw unknown;
    if (/[БДЖФШЮ]|\[[^\]]*[\uE000-\uE0FF]/.test(details.pattern)) throw unknown;
    return details;
  });
  const [{ pattern: plain, flags, options }] = variants;
  if (!anchors.length && !references.length && !options && flags === 'dgu')
    if (!ending || !/\\\d/.test(plain)) return plain;
  let first: string | undefined;
  const body = variants
    .map(({ pattern: text, flags: mode, options: { hiddenCaptures = [], ...extra } = {} }) => {
      let groups = 0;
      const marked = text.replace(/\\[^]|\[(?:\\[^]|[^\]])*\]|\((?!\?(?:[^<]|<[=!]))/g, (part) =>
        part === '(' && (groups += 1) && hiddenCaptures.includes(groups) ? '(Ю' : part,
      );
      const parts = first?.split('\uFFFF') ?? [];
      const start = parts[0]?.length;
      const anchor = marked.slice(
        start,
        start + (marked.length - parts.join('').length) / (parts.length - 1),
      );
      const same = parts.length > 1 && parts.join(anchor) === marked;
      first ??= marked;
      return [
        same ? 'Б' + anchor : marked,
        mode === 'dgu' ? '' : mode,
        Object.keys(extra).length ? JSON.stringify(extra) : '',
      ]
        .join('Ш')
        .replace(/Ш+$/, '');
    })
    .join('Ж');
  return [
    '*' + body.replaceAll('\\', 'Д').replaceAll('|', 'Ф'),
    ...anchors.map((anchor) => '\\' + anchor),
    ...references.map((reference) => '=\\' + reference),
  ].join('|');
}

function shorten(rule: Json): Json {
  const short: Json = {};
  for (const [key, value] of Object.entries(rule))
    if (key === 'name' || key === 'contentName') {
      const scopes = value.split(/\s+/).map(shortScope).filter(Boolean);
      if (scopes.length) short[key] = scopes.join(' ');
    } else if (['match', 'begin', 'end', 'while'].includes(key))
      short[key] = convert(value, key === 'end' || key === 'while');
    else if (key === 'patterns') short[key] = value.map(shorten);
    else if (key === 'repository' || key === 'injections')
      short[key] = Object.fromEntries(
        Object.entries(value as Json).map(([name, item]) => [name, shorten(item)]),
      );
    else if (/captures$/i.test(key)) {
      const captures = Object.entries(value as Json)
        .map(([index, capture]) => [index, shorten(capture)] as const)
        .filter(([, capture]) => Object.keys(capture).length);
      if (captures.length || (key !== 'captures' && rule.captures))
        short[key] = Object.fromEntries(captures);
    } else if (key !== 'comment') short[key] = value;
  return short;
}

function grammar(language: string) {
  const {
    name,
    scopeName,
    patterns,
    repository,
    injections,
    balancedBracketSelectors,
    unbalancedBracketSelectors,
    embeddedLangs = [],
    injectTo,
  } = read(`langs/dist/${language}.mjs`).value;
  if (injectTo) throw new Error(`${language} adds itself to other grammars`);
  const missing = Object.keys(injections ?? {})
    .flatMap((selector) => selector.match(/[\w.:*]{2,}/g) ?? [])
    .find((selector) => !selectors.has(selector));
  if (missing) throw new Error(`${language} needs the scope ${missing}`);
  return {
    embeddedLangs: embeddedLangs as string[],
    text: JSON.stringify({
      name,
      scopeName,
      balancedBracketSelectors,
      unbalancedBracketSelectors,
      ...shorten({ patterns, injections: injections ?? {}, repository: repository ?? {} }),
    }),
  };
}

function difference(from: string, to: string) {
  const size = 12;
  const places = new Map<string, number[]>();
  for (let at = 0; at + size <= from.length; at += 1) {
    const key = from.slice(at, at + size);
    const list = places.get(key);
    if (list) list.push(at);
    else places.set(key, [at]);
  }
  const steps: (string | [number, number])[] = [];
  let added = '';
  let end = 0;
  let at = 0;
  while (at < to.length) {
    let start = 0;
    let length = 0;
    for (const place of places.get(to.slice(at, at + size)) ?? []) {
      let same = 0;
      while (place + same < from.length && from[place + same] === to[at + same]) same += 1;
      if (same > length || (same === length && Math.abs(place - end) < Math.abs(start - end)))
        [start, length] = [place, same];
    }
    if (length) {
      if (added) steps.push(added);
      added = '';
      steps.push([start - end, length]);
      end = start + length;
      at += length;
    } else added += to[at++];
  }
  if (added) steps.push(added);
  return steps;
}

function language(path: string) {
  const name = path.replace(/^dist\/|\.mjs$/g, '');
  if (name === 'dockerfile')
    return `export * from './docker.mjs';\nexport { default } from './docker.mjs';`;
  const { embeddedLangs, text } = grammar(name);
  const triggers = embedded[name] ?? {};
  const unknown = Object.keys(triggers).find((item) => !embeddedLangs.includes(item));
  if (unknown) throw new Error(`${name} no longer uses ${unknown}`);
  const always = embeddedLangs.filter((item) => !triggers[item]);
  const base = similar[name];
  const value = base
    ? `derive(text, ${JSON.stringify(difference(grammar(base).text, text))})`
    : 'text';
  const helpers = JSON.stringify(join(import.meta.dirname, 'shiki/grammar.js'));
  return [
    `import { derive, matching } from ${helpers};`,
    base ? `import { text } from './${base}.mjs';` : `export const text = ${JSON.stringify(text)};`,
    ...always.map((item, index) => `import always${index} from './${item}.mjs';`),
    `export default [${always.map((_, index) => `...always${index}, `).join('')}JSON.parse(${value})];`,
    `export const embedded = (code) => matching(code, [${Object.entries(triggers)
      .map(([item, trigger]) => `[${trigger}, () => import('./${item}.mjs')]`)
      .join(', ')}]);`,
  ].join('\n');
}

function theme(path: string) {
  const { colors, tokenColors } = read(`themes/${path}`).value;
  return `export default ${JSON.stringify({
    colors: Object.fromEntries(
      ['editor.foreground', 'editor.background'].map((name) => [name, colors[name]]),
    ),
    tokenColors,
  })};`;
}

export const shikiLanguages: Trim = {
  name: '@shikijs/langs',
  version,
  rewrite: (path) => (path === 'dist/index.mjs' ? null : language(path)),
};

export const shiki: Trim = {
  name: 'shiki',
  version,
  rewrite: (path) => {
    const [, name] = /^dist\/langs\/([\w-]+)\.mjs$/.exec(path) ?? [];
    return name
      ? `export * from '@shikijs/langs/${name}';\nexport { default } from '@shikijs/langs/${name}';`
      : null;
  },
};

export const shikiThemes: Trim = { name: '@shikijs/themes', version, rewrite: theme };

export const shikiEngine: Trim = {
  name: '@shikijs/engine-javascript',
  version,
  replace: { 'oniguruma-to-es': 'shiki/regexp.js' },
};
