import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { redactSecretText } from '../src/shared/secret-text.ts';
import { checkoutLock } from './checkout-lock.mjs';
import { reportPage } from './verify-report.mjs';

const root = resolve(import.meta.dirname, '..');
const folder = join(root, 'tests', 'flows');
const run = promisify(execFile);
const interrupted = new AbortController();
const sqliteBusy = 5;

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const plain = (error) =>
  redactSecretText(error.message)
    .replaceAll(`${root}/`, '')
    .replaceAll(homedir(), '~')
    .replace(/^✗ /, '')
    .trim();

async function testNod(copy, ...args) {
  try {
    const { stdout } = await run(process.execPath, [join(root, 'scripts/test-nod.mjs'), ...args], {
      cwd: root,
      env: { ...process.env, TEST_NOD_COPY: copy },
      maxBuffer: 64 * 1024 * 1024,
      signal: args[0] === 'stop' ? undefined : interrupted.signal,
    });
    return stdout.trim();
  } catch (error) {
    throw new Error(error.stderr?.trim() || error.stdout?.trim() || error.message, {
      cause: error,
    });
  }
}

function toolsFor(copy) {
  const nod = (...args) => testNod(copy, ...args);
  return {
    nod,
    async send(text) {
      await nod('find', 'role', 'textbox', 'fill', text, '--name', 'Message Nod');
      await nod('press', 'Enter');
    },
    see: (text) => nod('wait', '--text', text),
    click: (button) => nod('find', 'role', 'button', 'click', '--name', button, '--exact'),
    rows: async (sql) => JSON.parse(await nod('db', sql, '--json')),
  };
}

async function runFlow({ id, title, expected, steps: acts }, output, record) {
  const tools = toolsFor(id);
  const { nod } = tools;
  const proof = join(output, id);
  await mkdir(proof);
  const steps = [
    { name: 'Start a clean Nod', act: () => nod('restart') },
    ...Object.entries(acts).map(([name, act]) => ({ name, act })),
  ].map((step) => ({ ...step, status: 'not run' }));
  const flow = { id, title, expected, steps, problems: [] };
  const attempt = async (what, act) => {
    try {
      return await act();
    } catch (error) {
      flow.problems.push(`${what} ${plain(error)}`);
    }
  };
  let filming;
  for (const [index, step] of steps.entries()) {
    step.at = filming ? (Date.now() - filming) / 1000 : 0;
    try {
      await step.act(tools);
      step.status = 'passed';
    } catch (error) {
      step.status = 'failed';
      step.error = plain(error);
    }
    await attempt(`No screenshot of "${step.name}".`, async () => {
      const file = join(proof, `${index}.png`);
      await nod('screenshot', file);
      step.screenshot = file;
    });
    await attempt(`The log could not be read after "${step.name}".`, async () => {
      const errors = (await nod('log', 'errors', '--json')).split('\n').filter(Boolean);
      if (!errors.length) return;
      step.status = 'failed';
      const found = errors.map((line) => plain({ message: describe(JSON.parse(line)) }));
      step.error = [...new Set([step.error, ...found])].filter(Boolean).join('\n');
    });
    if (step.status === 'failed' || flow.problems.length) break;
    if (index === 0 && record)
      await attempt('The video did not start.', async () => {
        await nod('record', 'start', join(proof, 'video.webm'), '--cursor', '--fps', '10');
        filming = Date.now();
      });
  }
  if (filming)
    await attempt('The video was not saved.', async () => {
      await nod('record', 'stop');
      flow.video = join(proof, 'video.webm');
    });
  await attempt('The timeline was not saved.', async () =>
    writeFile(join(proof, 'log.txt'), `${await nod('log', 'all')}\n`),
  );
  await attempt('The test Nod did not stop.', () => nod('stop'));
  flow.passed = !flow.problems.length && steps.every(({ status }) => status === 'passed');
  return flow;
}

const describe = ({ kind, text, call }) => `${kind}: ${text ?? call?.reply?.text ?? 'failed'}`;

function claim(id) {
  try {
    return checkoutLock(`verify-${id}`, 0);
  } catch (error) {
    if (error.errcode !== sqliteBusy) throw error;
    throw new Error(`Another pnpm verify is running ${id}. Wait for it to finish.`, {
      cause: error,
    });
  }
}

function print(flow) {
  console.log(`\n${flow.passed ? 'Passed' : 'Failed'}: ${flow.title} (${flow.id})`);
  for (const { name, status, error } of flow.steps) {
    console.log(`  ${{ passed: '✓', failed: '✗' }[status] ?? '·'} ${name}`);
    if (error) console.log(error.replace(/^/gm, '      '));
  }
  for (const problem of flow.problems) console.log(`  ✗ ${problem}`);
}

async function verify(ids, record) {
  if (record && spawnSync('ffmpeg', ['-version']).error)
    throw new Error(
      'The video needs ffmpeg. Install it with brew install ffmpeg or apt install ffmpeg, or add --no-video.',
    );
  const flows = await Promise.all(ids.map(load));
  const claims = ids.map(claim);
  const commit = git('rev-parse', '--short', 'HEAD');
  const changed = Boolean(git('status', '--porcelain'));
  const output = mkdtempSync(join('/tmp', `nod-verify-${commit}-`));
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      interrupted.abort();
      console.error('Stopping the test Nods.');
      await Promise.allSettled(ids.map((id) => testNod(id, 'stop')));
      process.exit(1);
    });
  console.log(`Running ${ids.join(', ')}. Don't edit the app until this finishes.`);
  const results = await Promise.all(
    flows.map(async (flow) => {
      const result = await runFlow(flow, output, record);
      print(result);
      return result;
    }),
  );
  for (const held of claims) held.close();
  const report = join(output, 'report.html');
  await writeFile(
    report,
    await reportPage(results, {
      commit,
      changed,
      branch: git('branch', '--show-current') || 'no branch',
      at: new Date(),
    }),
  );
  console.log(`\nReport: ${report}`);
  if (results.some(({ passed }) => !passed)) process.exitCode = 1;
}

const load = async (id) => ({
  id,
  ...(await import(pathToFileURL(join(folder, `${id}.mjs`)).href)).default,
});

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { all: { type: 'boolean' }, 'no-video': { type: 'boolean' } },
  });
  const known = readdirSync(folder)
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => basename(file, '.mjs'));
  const unknown = positionals.filter((id) => !known.includes(id));
  if (unknown.length)
    throw new Error(`There is no flow ${unknown.join(', ')}. There are ${known.join(', ')}.`);
  const ids = values.all ? known : [...new Set(positionals)];
  if (ids.length) await verify(ids, !values['no-video']);
  else {
    console.log(`Run saved flows on test copies of Nod and get a report with screenshots and a video.

  pnpm verify <flow …>    run one or more at the same time
  pnpm verify --all       run them all
  --no-video              leave out the video, which needs ffmpeg
\nFlows:`);
    for (const { id, title } of await Promise.all(known.map(load)))
      console.log(`  ${id.padEnd(22)}  ${title}`);
    console.log('\nGuide: docs/src/content/docs/contribute/test-nod.md');
  }
} catch (error) {
  console.error(plain(error));
  process.exitCode = 1;
}
