import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { execute } from './commands.mjs';
import { readState, removePath } from './files.mjs';

const absent = (error) => {
  if (error.code !== 'ENOENT') throw error;
};

const computerId = (root, generation) =>
  createHash('sha256')
    .update(generation ? `${root}\0${generation}` : root)
    .digest('hex')
    .slice(0, 12);

export const computersFolder = (home = homedir()) => join(home, '.nod-desktop');

export async function readComputer(root, home = homedir()) {
  const path = join(root, 'desktop-runtime/state.json');
  const saved = (await readState(path, ({ version }) => version === 1)) ?? {};
  const own = join(computersFolder(home), computerId(root));
  const recorded = typeof saved.limaHome === 'string' ? saved.limaHome : own;
  const movedRoot = join(dirname(dirname(recorded)), relative(home, root));
  const origin = [root, saved.root, movedRoot].find(
    (path) => typeof path === 'string' && computerId(path, saved.generation) === basename(recorded),
  );
  return {
    ...(origin && saved),
    version: 1,
    root: origin ?? root,
    limaHome: origin ? join(computersFolder(home), basename(recorded)) : own,
  };
}

export const computerIdentity = ({ root }) => computerId(root);

export const computerFolders = (root, { limaHome }) => [
  ...new Set([limaHome, join(dirname(limaHome), computerId(root))]),
];

export const savedDataMissing = (folder) =>
  Object.assign(
    new Error(
      `Your conversations are still in Nod’s earlier private computer in ${folder}, and that computer is gone. Put the folder back, for example from a backup. Nod continues by itself.`,
    ),
    { code: 'NOD_DATABASE_MOVE_FAILED' },
  );

export async function settleComputer({ saved, save, onNote }) {
  const { notice } = saved;
  delete saved.notice;
  delete saved.unproven;
  delete saved.refused;
  saved.used = true;
  await save();
  if (notice) onNote?.(notice);
  return notice;
}

export async function computerDisk(instance) {
  for (const name of ['disk', 'diffdisk']) {
    const path = join(instance, name);
    if (await lstat(path).catch(absent)) return path;
  }
}

async function commands() {
  if (process.platform !== 'linux')
    return (await execute('/bin/ps', ['-axww', '-o', 'pid=,command='], { timeout: 30_000 }))
      .split('\n')
      .map((line) => line.trim().split(/\s+(.*)/, 2));
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
  return Promise.all(
    pids.map(async (pid) => [
      pid,
      (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).replaceAll('\0', ' '),
    ]),
  );
}

export async function computerProcesses(instance) {
  const folder = `${await realpath(instance).catch(() => instance)}/`;
  return (await commands())
    .filter(
      ([, command]) => command?.includes(folder) && /\/(?:limactl|qemu-system-\w+) /.test(command),
    )
    .map(([pid, command]) => ({ pid: Number(pid), agent: command.includes(' hostagent ') }));
}

const talk = (path, message = '') =>
  new Promise((resolve) => {
    let answered = false;
    const socket = connect(path, () => {
      answered = true;
      if (message) socket.write(message);
      else socket.destroy();
    });
    socket.setTimeout(10_000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('close', () => resolve(answered));
    socket.resume();
  });

async function until(done, patience) {
  const end = Date.now() + patience;
  while (!(await done())) {
    if (Date.now() >= end) return false;
    await delay(500);
  }
  return true;
}

export async function stopComputer(instance, { force = false, patience = 90_000 } = {}) {
  const stopped = async () => !(await computerProcesses(instance)).length;
  const send = (processes, signal) => {
    for (const { pid } of processes)
      try {
        process.kill(pid, signal);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
  };
  const agents = (await computerProcesses(instance)).filter(({ agent }) => agent);
  if (agents.length && !force) {
    send(agents, 'SIGINT');
    await until(stopped, patience);
  }
  send(await computerProcesses(instance), 'SIGKILL');
  if (!(await until(stopped, 10_000))) throw new Error('The Nod computer is still running.');
  if (
    process.platform === 'linux' &&
    (await talk(join(instance, 'qmp.sock'), '{"execute":"qmp_capabilities"}\n{"execute":"quit"}\n'))
  )
    await until(async () => !(await talk(join(instance, 'ha.sock'))), 10_000);
  for (const name of (await readdir(instance).catch(absent)) ?? [])
    if (/\.(?:pid|sock|tmp)$/.test(name)) await removePath(join(instance, name));
}

const bootStages = [
  ['kernel-panic', /Kernel panic - not syncing/],
  ['filesystem-error', /UNEXPECTED INCONSISTENCY|fsck failed|EXT4-fs error|unable to mount root/i],
  ['emergency', /emergency mode|Give root password for maintenance|\(initramfs\)/i],
  ['login', /\blogin: /],
  ['other', /\S/],
];

export async function bootLog(instance, since, exited) {
  const parts = [];
  let console = '';
  const read = async (name) => {
    const path = join(instance, name);
    return stat(path)
      .then(({ mtimeMs }) => (mtimeMs < since ? '' : readFile(path, 'latin1')))
      .catch(() => '');
  };
  for (let left = exited ? 10 : 0; left > 0; left--) {
    if ((await read('ha.stderr.log')).includes('"level":"fatal"')) break;
    await delay(100);
  }
  for (const name of ['ha.stderr.log', 'serial.log', 'serialp.log', 'serialv.log']) {
    const log = await read(name);
    if (name.startsWith('serial')) console += log.slice(-256 * 1024);
    const tail = log
      .slice(-6_000)
      .replace(/\x1b(?:\[[0-9;?]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\)|.)/g, '')
      .replace(/[^\n\x20-\x7e]/g, '')
      .slice(-2_000)
      .trim();
    if (tail) parts.push(`${name}:\n${tail}`);
  }
  const stage = bootStages.find(([, pattern]) => pattern.test(console))?.[0] ?? 'silent';
  return { text: parts.join('\n'), stage };
}
