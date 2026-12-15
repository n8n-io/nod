import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const dockerfile = await readFile(
  new URL('../deployment/self-host/Dockerfile', import.meta.url),
  'utf8',
);
const cliCheck = dockerfile
  .split('\n')
  .map((line) => line.trim())
  .find((line) => line.startsWith('RUN test -s "$(command -v docker)"'));

const run = async (source: string) => {
  assert.ok(cliCheck);
  const directory = await mkdtemp(join(tmpdir(), 'nod-docker-cli-'));
  const binary = join(directory, 'docker');
  await writeFile(binary, source);
  await chmod(binary, 0o755);
  try {
    await exec('sh', ['-c', cliCheck.slice('RUN '.length)], {
      env: { PATH: `${directory}:${process.env.PATH ?? ''}` },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

test('self-hosted server image rejects an empty Docker CLI', async () => {
  assert.equal(
    cliCheck,
    'RUN test -s "$(command -v docker)" && docker --version | grep -q \'Docker version\'',
  );
  await assert.rejects(run(''));
  await assert.rejects(run('#!/bin/sh\n'));
  await run('#!/bin/sh\nprintf "%s\\n" "Docker version 29.10.2, build synthetic"\n');
});
