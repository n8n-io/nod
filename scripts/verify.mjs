import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const root = resolve(import.meta.dirname, '..');
const map = JSON.parse(readFileSync(resolve(root, 'scripts/feature-map.json'), 'utf8'));
const image = 'postgres:17-alpine';
const container = `nod-verify-${process.pid}`;
const folder = join(tmpdir(), 'nod-verify');
const quietMinutes = 5;
const running = new Set();
const runs = new Map();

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
  stop(
    `The disposable database did not accept connections within 30 seconds: ${logs.stderr.trim()}`,
  );
}

function stopTests(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function runTests(file, database) {
  const caseLog = join(folder, `${process.pid}-${file.replaceAll('/', '-')}.jsonl`);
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
        file,
      ],
      {
        cwd: root,
        env: { ...process.env, TEST_DATABASE_URL: database, FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      },
    );
    running.add(child);
    let output = '';
    let quiet = false;
    let timer;
    const heard = (chunk = '') => {
      output += chunk;
      clearTimeout(timer);
      timer = setTimeout(() => {
        quiet = true;
        stopTests(child);
      }, quietMinutes * 60_000);
    };
    heard();
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', heard);
    const settle = (code, error) => {
      clearTimeout(timer);
      running.delete(child);
      const cases = (existsSync(caseLog) ? readFileSync(caseLog, 'utf8') : '')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      rmSync(caseLog, { force: true });
      const failed = cases.some((item) => item.result === 'failed');
      done({
        file,
        output,
        cases,
        failure: error
          ? `did not start: ${error}`
          : code !== 0 && !quiet && !failed
            ? `exited with code ${code} and named no failed case`
            : undefined,
        gap: quiet
          ? `printed nothing for ${quietMinutes} minutes and was stopped after ${cases.length} cases`
          : code === 0 && cases.length === 0
            ? 'ran no case'
            : undefined,
      });
    };
    child.on('error', (error) => settle(1, error.message));
    child.on('close', (code) => settle(code));
  });
}

function count(output, name) {
  const match = output.match(new RegExp(`^ℹ ${name} (\\d+)$`, 'm'));
  return match ? Number(match[1]) : 0;
}

function list(items) {
  return `${items.slice(0, 5).join('; ')}${items.length > 5 ? `; and ${items.length - 5} more` : ''}`;
}

function flowResult(id) {
  const mine = map.flows[id].verify.tests.map((file) => runs.get(file));
  const cases = mine.flatMap((run) =>
    run.cases.map((item) => ({ ...item, name: `${item.name} (${run.file})` })),
  );
  const named = (kind) => cases.filter((item) => item.result === kind).map((item) => item.name);
  const failed = [
    ...mine.filter((run) => run.failure).map((run) => `${run.file} ${run.failure}`),
    ...named('failed'),
  ];
  const gaps = [
    ...mine.filter((run) => run.gap).map((run) => `${run.file} ${run.gap}`),
    ...named('skipped').map((name) => `skipped ${name}`),
  ];
  const result = failed.length ? 'failed' : gaps.length ? 'not proven' : 'tests passed';
  return [
    `${result}: ${named('passed').length} of ${cases.length} cases passed`,
    ...(failed.length ? [`Failed: ${list(failed)}`] : []),
    ...(gaps.length ? [`Not proven: ${list(gaps)}`] : []),
  ].join('. ');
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

process.on('exit', () => {
  for (const child of running) stopTests(child);
  removeDatabase();
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

mkdirSync(folder, { recursive: true });
const database = await startDatabase();
console.log(
  `Verifying ${flows.join(', ')} on a disposable database. Each flow's result prints when its tests end.`,
);
const results = new Map();
for (const id of flows) {
  const fresh = map.flows[id].verify.tests.filter((file) => !runs.has(file));
  if (fresh.length) console.log(`\nRunning ${fresh.join(' ')} for ${id}.\n`);
  await Promise.all(
    fresh.map(async (file) => {
      const run = await runTests(file, database);
      runs.set(file, run);
      process.stdout.write(run.output);
    }),
  );
  results.set(id, flowResult(id));
  console.log(`\n${id}: ${results.get(id)}`);
}

const seconds = Math.round((Date.now() - startedAt) / 1000);
const total = (name) => [...runs.values()].reduce((sum, run) => sum + count(run.output, name), 0);
const result =
  ['failed', 'not proven'].find((kind) =>
    [...results.values()].some((text) => text.startsWith(kind)),
  ) ?? 'tests passed';

const report = [
  `## Verify: ${flows.join(', ')}`,
  '',
  `- Commit: ${commit}${dirty ? ' with uncommitted changes, so this is not proof for the commit alone' : ''}`,
  `- Result: ${result}`,
  `- Tests: ${tests.join(' ')}`,
  `- Counts: ${total('tests')} run, ${total('pass')} passed, ${total('fail')} failed, ${total('cancelled')} cancelled, ${total('skipped') + total('todo')} skipped, in ${seconds} seconds`,
  `- Database: disposable ${image} container, removed after the run`,
  '- Not checked: the interface. This command does not open Nod. Perform the steps below in a running Nod with made-up data and compare what you see with the expected result.',
  ...flows.flatMap((id) => {
    const flow = map.flows[id];
    return [
      '',
      `### ${id}: ${flow.name}`,
      '',
      `Tests: ${results.get(id)}`,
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
