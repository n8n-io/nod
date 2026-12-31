import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { commentFailures } from '../../scripts/code-comments.mjs';

const checker = fileURLToPath(new URL('../../scripts/check-architecture.mjs', import.meta.url));

function reported(name, ...lines) {
  const source = ts.createSourceFile(name, lines.join('\n'), ts.ScriptTarget.Latest, true);
  return commentFailures(name, source).map((failure) => /^(.+?:\d+): /.exec(failure)[1]);
}

test('every kind of code comment is reported with its file and line', () => {
  assert.deepEqual(
    reported(
      'src/web/sample.tsx',
      'import { load } from "./load";',
      '// a line comment',
      'const a = 1; /* a block comment */',
      '/**',
      ' * A JSDoc block',
      ' */',
      'export function empty() {',
      '  // inside an empty block',
      '}',
      'export const view = (',
      '  <div>',
      '    {/* inside JSX braces */}',
      '    {load(a /* inside call */)}',
      '  </div>',
      ');',
      'const b = 2; // at the end of a line',
      '// at the end of the file',
    ),
    [
      'src/web/sample.tsx:2',
      'src/web/sample.tsx:3',
      'src/web/sample.tsx:4',
      'src/web/sample.tsx:8',
      'src/web/sample.tsx:12',
      'src/web/sample.tsx:13',
      'src/web/sample.tsx:16',
      'src/web/sample.tsx:17',
    ],
  );
});

test('comment-like text in strings, templates, regular expressions and JSX text is accepted', () => {
  assert.deepEqual(
    reported(
      'scripts/sample.tsx',
      '#!/usr/bin/env node',
      'const site = "https://example.com";',
      'const pattern = /https?:\\/\\/[^/]+\\/*/g;',
      'const block = `/* ${site} // */`;',
      "const single = '/* not a comment */';",
      'export const view = <p>// not a comment /* either */ {site}</p>;',
      'export const ratio = pattern.lastIndex / 2 / 3;',
    ),
    [],
  );
});

test('a complete reference directive before the first statement is accepted', () => {
  assert.deepEqual(
    reported(
      'src/sample.d.ts',
      '/// <reference types="vite/client" />',
      "/// <reference path='./globals.d.ts' />",
      'export type Sample = string;',
    ),
    [],
  );
});

test('an incomplete or misplaced reference directive is reported', () => {
  assert.deepEqual(
    reported(
      'src/sample.ts',
      '/// <reference this needs fixing',
      'export const tries = 3;',
      '/// <reference types="node" />',
    ),
    ['src/sample.ts:1', 'src/sample.ts:3'],
  );
});

test('the architecture check stops with one line when git cannot run', (t) => {
  const empty = mkdtempSync(join(tmpdir(), 'no-git-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [checker], {
    encoding: 'utf8',
    env: { PATH: empty },
  });
  assert.equal(result.status, 1);
  const lines = result.stderr.trim().split('\n');
  assert.equal(lines.length, 1, result.stderr);
  assert.match(lines[0], /git/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
});
