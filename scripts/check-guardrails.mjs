import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repository = resolve(import.meta.dirname, '..');
const baselineFile = 'scripts/guardrails-baseline.json';
const code = /\.[cm]?[jt]sx?$/;
const linted = (path) =>
  (code.test(path) || path.endsWith('.astro')) && !path.startsWith('src/web/lib/clay/');
const off = (value) => value === 'off' || (Array.isArray(value) && value[0] === 'off');
const emptyCatch = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
const exemption = new RegExp(
  `(?:${['oxlint', 'eslint'].join('|')})-disable|@ts-(?:ignore|expect-error|nocheck)`,
  'g',
);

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
    measure: ({ text }) => text.match(emptyCatch)?.length ?? 0,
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
  for (const path of listFiles(root)) {
    const active = ruleList.filter((rule) => rule.files(path));
    if (!active.length) continue;
    const text = readFileSync(resolve(root, path), 'utf8');
    for (const rule of active) {
      const found = rule.measure({ path, text });
      const entries = typeof found === 'number' ? [['', found]] : Object.entries(found);
      for (const [name, value] of entries)
        if (value > 0) counts[rule.id][name ? `${path}#${name}` : path] = value;
    }
  }
  return counts;
}

const pathOf = (key) => key.split('#')[0];

export function compare(baseline, current, renames = new Map()) {
  const rises = [];
  const drops = [];
  for (const rule of new Set([...Object.keys(baseline), ...Object.keys(current)])) {
    const allowed = {};
    for (const [key, value] of Object.entries(baseline[rule] ?? {})) {
      const path = pathOf(key);
      const moved = renames.has(path) ? renames.get(path) + key.slice(path.length) : key;
      allowed[moved] = (allowed[moved] ?? 0) + value;
    }
    const now = current[rule] ?? {};
    for (const key of [...new Set([...Object.keys(allowed), ...Object.keys(now)])].sort()) {
      const entry = { rule, key, was: allowed[key] ?? 0, now: now[key] ?? 0 };
      if (entry.now > entry.was) rises.push(entry);
      else if (entry.now < entry.was) drops.push(entry);
    }
  }
  return { rises, drops };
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

function localRenames(root, baseline, current) {
  let renames = new Map();
  try {
    const output = execFileSync(
      'git',
      ['diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', 'HEAD'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    ({ renames } = parseRenames(output));
  } catch {
    renames = new Map();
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
  return renames;
}

export function layerOf(key) {
  const folders = pathOf(key).split('/').slice(0, -1);
  return folders.slice(0, folders[0] === 'src' && folders[1] === 'web' ? 3 : 2).join('/') || '.';
}

function describe(rises, ruleList) {
  const lines = [];
  for (const rule of new Set(rises.map((rise) => rise.rule))) {
    const found = rises.filter((rise) => rise.rule === rule);
    lines.push(`${rule}: ${found.length} above the baseline`);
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
  const current = measure();
  if (args.includes('--json')) {
    console.log(JSON.stringify(current));
    return 0;
  }
  if (args.includes('--report')) {
    for (const [rule, entries] of Object.entries(current)) {
      const layers = {};
      for (const [key, value] of Object.entries(entries))
        layers[layerOf(key)] = (layers[layerOf(key)] ?? 0) + value;
      console.log(rule);
      for (const layer of Object.keys(layers).sort()) console.log(`  ${layer}: ${layers[layer]}`);
    }
    return 0;
  }
  const path = resolve(repository, baselineFile);
  const baseline = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const { rises, drops } = compare(baseline, current, localRenames(repository, baseline, current));
  if (args.includes('--update')) {
    const raised = new Set(
      args.filter((arg) => arg.startsWith('--raise=')).flatMap((arg) => arg.slice(8).split(',')),
    );
    const blocked = rises.filter((rise) => !raised.has(rise.rule));
    const next = structuredClone(current);
    for (const rise of blocked) {
      if (rise.was > 0) next[rise.rule][rise.key] = rise.was;
      else delete next[rise.rule][rise.key];
    }
    writeFileSync(path, serialize(next));
    if (!blocked.length) return 0;
    console.error(describe(blocked, rules).join('\n'));
    console.error(
      '\nThe baseline only goes down. A person who accepts a rise runs this with --raise=<rule>.',
    );
    return 1;
  }
  if (rises.length) {
    console.error(describe(rises, rules).join('\n'));
    console.error(
      '\nFix these. Only a person with write access can accept a rise, with a /bypass comment on the pull request.',
    );
  }
  if (drops.length)
    console.error(
      `${drops.length} baseline ${drops.length === 1 ? 'entry is' : 'entries are'} lower now. Run pnpm run lint:baseline and commit ${baselineFile}.`,
    );
  if (rises.length || drops.length) return 1;
  console.log('Guardrail baseline checks passed.');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  process.exitCode = run(process.argv.slice(2));
