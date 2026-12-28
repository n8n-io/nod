import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(desktop, '..');
const electron = createRequire(join(desktop, 'package.json'))('electron');
const options = process.argv.slice(2);
const agent = options.find((value) => /^--agent(?:=\d+)?$/.test(value));
const say = (message) => console.log(`[desktop:dev] ${message}`);
const script = (name) =>
  new Promise((done) =>
    spawn(process.execPath, [join(desktop, 'scripts', name)], { stdio: 'inherit' }).once(
      'exit',
      (code) => done(code === 0),
    ),
  );
const freePort = () =>
  new Promise((done, failed) => {
    const socket = createServer()
      .once('error', failed)
      .listen(0, '127.0.0.1', () => {
        const { port } = socket.address();
        socket.close(() => done(port));
      });
  });

if (!(await script('postgres-binaries.mjs')) || !(await script('build-ui.mjs'))) process.exit(1);
const profile = agent
  ? await mkdtemp(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'nod-agent-'))
  : undefined;
const debugPort = agent ? Number(agent.split('=')[1]) || (await freePort()) : undefined;
const env = {
  ...process.env,
  NOD_DESKTOP_DEV: 'true',
  ...(profile ? { NOD_DESKTOP_USER_DATA: profile } : {}),
};
const launch = (args, stdio) => spawn(electron, ['.', ...args], { cwd: desktop, env, stdio });
const args = [
  ...options.filter((value) => value !== agent),
  ...(debugPort ? [`--remote-debugging-port=${debugPort}`] : []),
];
let restarting = false;
let closing = false;
let watchers = [];

function start() {
  launch(args, 'inherit').once('exit', async (code) => {
    if (restarting && !closing) {
      restarting = false;
      return start();
    }
    for (const watcher of watchers) watcher.close();
    if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    process.exit(code ?? 0);
  });
  if (agent) say(`Agent mode: debugging port ${debugPort}, throwaway profile ${profile}`);
}

function restart(file) {
  say(`${file} changed. Restarting the app.`);
  restarting = true;
  launch(['--quit'], 'ignore');
}

let building = false;
let stale = false;
async function rebuild(file) {
  stale = true;
  if (building) return;
  building = true;
  while (stale) {
    stale = false;
    say(`${file} changed. Rebuilding the setup window.`);
    await script('build-ui.mjs');
  }
  building = false;
}

function onChange(directory, act) {
  let timer;
  return watch(join(root, directory), { recursive: true }, (_event, file) => {
    if (!file || !/\.(?:[cm]?js|tsx?|json|css|html)$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(() => act(join(directory, file)), 200);
  });
}

watchers = [
  ...['desktop/main', 'desktop/preload', 'desktop/runtime'].map((directory) =>
    onChange(directory, restart),
  ),
  ...['apps', 'ports', 'providers', 'runtime', 'server', 'shared'].map((directory) =>
    onChange(join('src', directory), restart),
  ),
  ...['desktop/ui', 'src/web', 'src/shared'].map((directory) => onChange(directory, rebuild)),
];
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    closing = true;
    launch(['--quit'], 'ignore');
  });
start();
