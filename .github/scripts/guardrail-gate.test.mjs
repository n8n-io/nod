import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  compare,
  findComments,
  measure,
  parseRenames,
  rules,
} from '../../scripts/check-guardrails.mjs';
import { countRises, decide, readBypasses } from './guardrail-gate.mjs';

test('a removed violation does not hide a new one, and a moved file keeps its count', () => {
  const baseline = { effects: { 'src/web/a.tsx': 2, 'src/web/b.tsx': 1 } };
  const swapped = compare(baseline, { effects: { 'src/web/a.tsx': 1, 'src/web/b.tsx': 2 } });
  assert.deepEqual(swapped.rises, [{ rule: 'effects', key: 'src/web/b.tsx', was: 1, now: 2 }]);
  assert.deepEqual(swapped.drops, [{ rule: 'effects', key: 'src/web/a.tsx', was: 2, now: 1 }]);
  const { renames, changed } = parseRenames(
    ['R100', 'src/web/a.tsx', 'src/web/features/a.tsx', 'M', 'src/web/b.tsx', ''].join('\0'),
  );
  assert.deepEqual(changed, ['src/web/a.tsx', 'src/web/features/a.tsx', 'src/web/b.tsx']);
  const moved = { effects: { 'src/web/features/a.tsx': 2, 'src/web/b.tsx': 1 } };
  assert.deepEqual(compare(baseline, moved, renames), { rises: [], drops: [], totals: [] });
  assert.equal(compare(baseline, moved).rises.length, 1);
});

test('a split keeps its total, one more is refused with both totals, and a file outside the change stays strict', () => {
  const baseline = { effects: { 'src/web/a.tsx': 2, 'src/web/b.tsx': 1 } };
  const inChange = ['src/web/a.tsx', 'src/web/features/a.tsx', 'src/web/features/row.tsx'];
  const split = { 'src/web/features/a.tsx': 1, 'src/web/features/row.tsx': 1, 'src/web/b.tsx': 1 };
  const carried = compare(baseline, { effects: split }, new Map(), inChange);
  assert.deepEqual(carried.rises, []);
  assert.equal(carried.drops.length, 3);
  const grown = { effects: { ...split, 'src/web/features/row.tsx': 2 } };
  const refused = compare(baseline, grown, new Map(), inChange);
  assert.deepEqual(
    refused.rises.map((rise) => rise.key),
    ['src/web/features/a.tsx', 'src/web/features/row.tsx'],
  );
  assert.deepEqual(
    refused.totals.map((total) => [total.rule, total.was, total.now, total.held.length]),
    [['effects', 2, 3, 1]],
  );
  const outside = { effects: { ...split, 'src/web/b.tsx': 2 } };
  assert.deepEqual(
    compare(baseline, outside, new Map(), inChange).rises.map((rise) => rise.key),
    ['src/web/b.tsx'],
  );
});

test('a bypass needs write access, the rule and the listed violations', () => {
  const rises = [{ rule: 'effects', key: 'src/web/b.tsx', was: 1, now: 2 }];
  const [listed] = decide(rises, [], []);
  assert.equal(listed.bypass, null);
  const comment = (login, body, type = 'User') => ({ body, user: { login, type } });
  const canWrite = (login) => login === 'maintainer';
  const accept = `/bypass effects ${listed.print}: one effect until the hook lands`;
  const read = (comments) => decide(rises, [], readBypasses(comments, canWrite))[0].bypass;
  assert.equal(read([comment('maintainer', accept)])?.reason, 'one effect until the hook lands');
  assert.equal(read([comment('visitor', accept)]), null);
  assert.equal(read([comment('maintainer', accept, 'Bot')]), null);
  assert.equal(read([comment('maintainer', `/bypass effects ${listed.print}:`)]), null);
  assert.equal(read([comment('maintainer', accept.replace('effects', 'timers'))]), null);
  const more = [...rises, { rule: 'effects', key: 'src/web/c.tsx', was: 0, now: 1 }];
  assert.equal(
    decide(more, [], readBypasses([comment('maintainer', accept)], canWrite))[0].bypass,
    null,
  );
  const checker = decide([], [{ path: 'scripts/check-guardrails.mjs', blob: 'aaa' }], []);
  assert.equal(checker[0].rule, 'checker');
  const edited = decide([], [{ path: 'scripts/check-guardrails.mjs', blob: 'bbb' }], []);
  assert.notEqual(checker[0].print, edited[0].print);
});

test('comments are counted, also inside a catch block, and look-alikes are not', () => {
  const slashes = '/'.repeat(2);
  const open = `/${'*'}`;
  const close = `${'*'}/`;
  const count = (source) => findComments(source).length;
  assert.equal(count(`const a = 1; ${slashes} why\n`), 1);
  assert.equal(count(`${open}${'*'} about b ${close}\nconst b = 2;\n`), 1);
  assert.equal(count(`const c = <p>{${open} hidden ${close}}</p>;\n`), 1);
  assert.equal(count(`const d = \`\${e ${open} inner ${close}}\`;\n`), 1);
  const quiet = [
    '#!/usr/bin/env node',
    `${slashes}/ <reference types="vite/client" />`,
    `const url = 'https:${slashes}example.test/a';`,
    `const glob = "src/**/${'*'}.ts";`,
    `const pattern = /^https?:\\/\\/[^/]+\\/${'*'}/.test(url) ? 4 / 2 : 1;`,
    `const text = \`${slashes} not a comment \${url} ${open} nor this ${close}\`;`,
    `const link = <a href="https:${slashes}example.test">https:${slashes}example.test</a>;`,
  ].join('\n');
  assert.equal(count(quiet), 0);
  const swallowed = ['try { run(); } catch', `{ ${slashes} ignored\n}`].join(' ');
  const counted = (id, path) =>
    rules.find((rule) => rule.id === id).measure({ path, text: swallowed });
  assert.equal(counted('comment', 'src/server/a.ts'), 1);
  assert.equal(counted('empty-catch', 'src/server/a.ts'), 1);
  const comment = rules.find((rule) => rule.id === 'comment');
  assert.equal(comment.files('src/web/lib/clay/models.js'), false);
  assert.equal(comment.files('docs/src/scripts/nod-avatars/mesh.js'), false);
  assert.equal(comment.files('tests/browser.test.ts'), true);
});

test('a new disable comment or switched-off rule is counted in a checkout', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nod-guardrails-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    await mkdir(join(root, 'src/web'), { recursive: true });
    await writeFile(join(root, '.oxlintrc.json'), JSON.stringify({ rules: { 'no-empty': 'off' } }));
    await writeFile(join(root, 'src/web/a.tsx'), `// ${'oxlint'}-disable-next-line\nexport {};\n`);
    await writeFile(join(root, 'src/web/b.tsx'), 'export {};\n');
    const { rises } = compare({}, measure(root));
    assert.deepEqual(
      rises.map((rise) => [rise.rule, rise.key, rise.now]),
      [
        ['lint-off', '.oxlintrc.json#no-empty', 1],
        ['lint-disable', 'src/web/a.tsx', 1],
        ['comment', 'src/web/a.tsx', 1],
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a style that reads a custom property nothing sets is counted, and a set, fallback or library one is not', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nod-guardrails-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    await mkdir(join(root, 'src/web'), { recursive: true });
    await writeFile(join(root, 'src/web/tokens.css'), ':root {\n  --ink: black;\n}\n');
    await writeFile(join(root, 'src/web/a.tsx'), "export const style = { '--row': 2 };\n");
    await writeFile(
      join(root, 'src/web/a.css'),
      '.a {\n  color: var(--ink);\n  order: var(--row);\n  width: var(--anchor-width);\n' +
        '  gap: var(--gap, 4px);\n  background: var(--canvas);\n}\n',
    );
    assert.deepEqual(measure(root)['css-var'], { 'src/web/a.css#--canvas': 1 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a new effect or timer fails in a page, and an effect in the hook folders waits for a person', async () => {
  const checkout = async (files) => {
    const root = await mkdtemp(join(tmpdir(), 'nod-guardrails-'));
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    return root;
  };
  const call = 'useEffect(() => {}, []);\n';
  const base = await checkout({ 'src/web/hooks/use-a.ts': call, 'src/web/pages/a.tsx': call });
  const head = await checkout({
    'src/web/hooks/use-a.ts': call + call,
    'src/web/pages/a.tsx': `${call}const label = 'useEffect(() => {})';\nuseEffectEvent(() => {});\n`,
    'src/web/components/b.tsx':
      "import { useEffect as run } from 'react';\nReact.useLayoutEffect(() => {}, []);\n",
    'src/web/components/c.tsx':
      'window.setTimeout(() => {\n  run(`${id}`, [1, 2]);\n}, 0);\nsetTimeout(run);\n' +
      "setTimeout(run, 400);\nsocket.setTimeout(0);\nconst label = 'setTimeout(run, 0)';\n" +
      'requestAnimationFrame(run);\n',
  });
  try {
    const baseline = { effect: { 'src/web/pages/a.tsx': 1 } };
    const listed = (rises) => rises.map((rise) => [rise.rule, rise.key, rise.now]);
    assert.deepEqual(listed(compare(baseline, measure(head)).rises), [
      ['effect', 'src/web/components/b.tsx', 2],
      ['timer-instant', 'src/web/components/c.tsx', 2],
      ['timer', 'src/web/components/c.tsx', 3],
      ['defer', 'src/web/components/c.tsx', 1],
    ]);
    assert.deepEqual(listed(countRises(base, head, baseline, new Map())), [
      ['effect', 'src/web/components/b.tsx', 2],
      ['effect-home', 'src/web/hooks/use-a.ts', 2],
      ['timer-instant', 'src/web/components/c.tsx', 2],
      ['timer', 'src/web/components/c.tsx', 3],
      ['defer', 'src/web/components/c.tsx', 1],
    ]);
  } finally {
    await rm(base, { recursive: true, force: true });
    await rm(head, { recursive: true, force: true });
  }
});
