import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
const map = JSON.parse(readFileSync(resolve(root, 'scripts/feature-map.json'), 'utf8'));
const image = 'postgres:17-alpine';
const container = `nod-verify-${process.pid}`;
const folder = join(tmpdir(), 'nod-verify');
const caseLog = join(folder, `${process.pid}.jsonl`);
let testRun;

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function stop(message) {
  console.error(message);
  process.exit(1);
}

function touchedFlows(base) {
  const changed = [
    ...git('diff', '--name-only', git('merge-base', 'HEAD', base)).split('\n'),
    ...git('ls-files', '--others', '--exclude-standard').split('\n'),
  ].filter(Boolean);
  return Object.entries(map.flows)
    .filter(([, flow]) =>
      [...flow.code, ...flow.verify.tests].some((path) =>
        changed.some((file) => file === path || file.startsWith(`${path}/`)),
      ),
    )
    .map(([id]) => id);
}

function removeDatabase() {
  spawnSync('docker', ['rm', '--force', '--volumes', container], { stdio: 'ignore' });
}

function removeAbandoned() {
  const listed = spawnSync(
    'docker',
    ['ps', '--all', '--filter=name=nod-verify-', '--format={{.Names}}'],
    { encoding: 'utf8' },
  );
  for (const name of (listed.stdout ?? '').split('\n').filter(Boolean)) {
    try {
      process.kill(Number(name.slice('nod-verify-'.length)), 0);
    } catch {
      spawnSync('docker', ['rm', '--force', '--volumes', name], { stdio: 'ignore' });
    }
  }
}

async function startDatabase() {
  removeAbandoned();
  const started = spawnSync(
    'docker',
    [
      'run',
      '--detach',
      '--rm',
      `--name=${container}`,
      '--publish=127.0.0.1::5432',
      '--env=POSTGRES_USER=nod',
      '--env=POSTGRES_PASSWORD=nod',
      '--env=POSTGRES_DB=nod',
      image,
    ],
    { encoding: 'utf8' },
  );
  if (started.error || started.status !== 0)
    stop(
      `Could not start the disposable database (${image}): ${started.error?.message ?? started.stderr.trim()}. Start Docker and run the command again.`,
    );
  const ready = [
    'exec',
    container,
    'pg_isready',
    '--host=127.0.0.1',
    '--username=nod',
    '--dbname=nod',
  ];
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (spawnSync('docker', ready, { stdio: 'ignore' }).status === 0) {
      const address = execFileSync('docker', ['port', container, '5432/tcp'], { encoding: 'utf8' });
      return `postgres://nod:nod@${address.trim().split('\n')[0]}/nod`;
    }
    await wait(250);
  }
  const logs = spawnSync('docker', ['logs', '--tail=5', container], { encoding: 'utf8' });
  removeDatabase();
  stop(
    `The disposable database did not accept connections within 30 seconds: ${logs.stderr.trim()}`,
  );
}

function runTests(tests, database) {
  return new Promise((done) => {
    const child = spawn(
      resolve(root, 'node_modules/.bin/tsx'),
      [
        '--import',
        './scripts/css-imports.mjs',
        '--test',
        '--test-reporter=spec',
        '--test-reporter-destination=stdout',
        '--test-reporter=./scripts/verify-reporter.mjs',
        `--test-reporter-destination=${caseLog}`,
        ...tests,
      ],
      {
        cwd: root,
        env: { ...process.env, TEST_DATABASE_URL: database, FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'inherit'],
        detached: true,
      },
    );
    testRun = child;
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.on('error', (error) => done({ output, code: 1, error: error.message }));
    child.on('close', (code) => done({ output, code }));
  });
}

function count(output, name) {
  const match = output.match(new RegExp(`^ℹ ${name} (\\d+)$`, 'm'));
  return match ? Number(match[1]) : null;
}

const args = process.argv.slice(2);
const baseAt = args.indexOf('--base');
const base = baseAt === -1 ? 'origin/main' : args.splice(baseAt, 2)[1];
const all = args.includes('--all');
if (all) args.splice(args.indexOf('--all'), 1);
const known = Object.keys(map.flows);
const unknown = args.filter((id) => !map.flows[id]);
if (unknown.length || base === undefined || (all && args.length))
  stop(
    `Usage: pnpm verify [flow ...] [--base <ref>], or pnpm verify --all for every flow. ${unknown.length ? `Unknown flow: ${unknown.join(', ')}. ` : ''}Flows in scripts/feature-map.json: ${known.join(', ')}.`,
  );
const flows = all ? known : args.length ? [...new Set(args)] : touchedFlows(base);
if (flows.length === 0) {
  console.log(
    `No flow's code or tests differ from ${base}. To verify one anyway, name it: ${known.join(', ')}.`,
  );
  process.exit(0);
}

const tests = [...new Set(flows.flatMap((id) => map.flows[id].verify.tests))];
const commit = git('rev-parse', 'HEAD');
const dirty = git('status', '--porcelain') !== '';
const startedAt = Date.now();

for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    if (testRun?.pid) process.kill(-testRun.pid, 'SIGTERM');
    removeDatabase();
    process.exit(1);
  });

mkdirSync(folder, { recursive: true });
let run;
try {
  const database = await startDatabase();
  console.log(`Running ${tests.join(' ')} for ${flows.join(', ')} on a disposable database.\n`);
  run = await runTests(tests, database);
} finally {
  removeDatabase();
}

const seconds = Math.round((Date.now() - startedAt) / 1000);
const counts = Object.fromEntries(
  ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map((name) => [
    name,
    count(run.output, name),
  ]),
);
const skippedCases = run.output
  .split('\n')
  .filter((line) => /# (SKIP|TODO)/.test(line))
  .map((line) =>
    line
      .trim()
      .replace(/^\S+\s+/, '')
      .replace(/\s+\(.*$/, ''),
  );
const unproven = (counts.skipped ?? 0) + (counts.todo ?? 0);
const result =
  run.error || run.code !== 0 || counts.fail || counts.cancelled || counts.tests === null
    ? 'failed'
    : counts.tests === 0 || unproven
      ? 'not proven'
      : 'tests passed';

const tree = realpathSync(root);
const cases = (existsSync(caseLog) ? readFileSync(caseLog, 'utf8') : '')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .map((item) => ({ ...item, file: item.file ? relative(tree, item.file) : '' }));
rmSync(caseLog, { force: true });

function flowResult(id) {
  const files = map.flows[id].verify.tests;
  const mine = cases.filter((item) => files.includes(item.file));
  const named = (kind) =>
    mine.filter((item) => item.result === kind).map((item) => `${item.name} (${item.file})`);
  const failed = named('failed');
  if (failed.length) return `failed: ${failed.slice(0, 5).join('; ')}`;
  const gaps = [
    ...named('skipped').map((name) => `skipped ${name}`),
    ...files
      .filter((file) => !mine.some((item) => item.file === file))
      .map((file) => `no case ran in ${file}`),
  ];
  return gaps.length ? `not proven: ${gaps.slice(0, 5).join('; ')}` : 'tests passed';
}

const report = [
  `## Verify: ${flows.join(', ')}`,
  '',
  `- Commit: ${commit}${dirty ? ' with uncommitted changes, so this is not proof for the commit alone' : ''}`,
  `- Result: ${result}`,
  `- Tests: ${tests.join(' ')}`,
  `- Counts: ${counts.tests ?? 'unknown'} run, ${counts.pass ?? 'unknown'} passed, ${counts.fail ?? 'unknown'} failed, ${counts.cancelled ?? 'unknown'} cancelled, ${unproven} skipped, in ${seconds} seconds`,
  ...(run.error ? [`- The test runner did not start: ${run.error}`] : []),
  ...(counts.tests === null && !run.error
    ? [`- The test runner exited with code ${run.code} before it printed a summary`]
    : []),
  ...(skippedCases.length
    ? [`- Skipped, so not proven: ${skippedCases.slice(0, 20).join('; ')}`]
    : []),
  `- Database: disposable ${image} container, removed after the run`,
  '- Not checked: the interface. This command does not open Nod. Perform the steps below in a running Nod with made-up data and compare what you see with the expected result.',
  ...flows.flatMap((id) => {
    const flow = map.flows[id];
    return [
      '',
      `### ${id}: ${flow.name}`,
      '',
      `Tests: ${flowResult(id)}`,
      '',
      `Open ${flow.verify.open}`,
      '',
      ...flow.verify.steps.map((step, index) => `${index + 1}. ${step}`),
      '',
      `Expected: ${flow.verify.expect}`,
    ];
  }),
  '',
].join('\n');

const file = join(folder, `${commit.slice(0, 12)}-${all ? 'all' : flows.join('+')}.md`);
writeFileSync(file, report);
console.log(`\n${report}\nSaved to ${file}`);
process.exitCode = result === 'tests passed' ? 0 : 1;
