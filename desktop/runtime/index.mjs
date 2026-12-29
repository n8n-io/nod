import { createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
  stat,
} from 'node:fs/promises';
import { cpus as hostCpus, homedir, totalmem } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { moveDatabase } from './database.mjs';
import {
  guestConfiguration,
  guestSwap,
  protectGuest,
  protectNetworks,
  restartFailedEngine,
  checkNetworks,
  rebuildStore,
} from './guest-config.mjs';
import { settleComputer } from './computer.mjs';
import { failureReason, ownerAction, repairable, withRepairs } from '../../src/shared/failures.mjs';
import { startupErrorFacts } from '../../src/shared/startup-feedback-facts.mjs';
import { containerFacts } from './computer-facts.mjs';
import {
  assetHash,
  availablePort,
  execute,
  findRuntimeAssets,
  openRuntimeAssets,
  removeUnusedRuntimes,
  freeSpace,
  requireSpace,
} from './assets.mjs';

export { availablePort, execute, installRuntimeArchive } from './assets.mjs';

const preparing = new Map();
const rebuilt = new Set();
const shellQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function stageGuestImage(source, target, sha256, signal) {
  signal?.throwIfAborted();
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const hash = createHash('sha256');
    const input = createReadStream(source);
    input.on('data', (chunk) => hash.update(chunk));
    await pipeline(input, createWriteStream(temporary, { flags: 'wx', mode: 0o600, flush: true }), {
      signal,
    });
    if (hash.digest('hex') !== sha256)
      throw new Error('The Nod guest image does not match its manifest.');
    signal?.throwIfAborted();
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch((cleanupError) => {
      error.details = [error.details, cleanupError.stack || cleanupError.message]
        .filter(Boolean)
        .join('\n');
    });
    throw error;
  }
}

export async function guestDiskIsEmpty(path, signal) {
  const before = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!before?.isFile()) return false;
  const zero = Buffer.alloc(1024 * 1024);
  let bytes = 0;
  for await (const chunk of createReadStream(path, { signal, highWaterMark: zero.length })) {
    bytes += chunk.length;
    if (!chunk.equals(zero.subarray(0, chunk.length))) return false;
  }
  signal?.throwIfAborted();
  const after = await lstat(path);
  return (
    after.isFile() &&
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.mtimeMs === after.mtimeMs &&
    before.ctimeMs === after.ctimeMs &&
    before.size === after.size &&
    bytes === after.size
  );
}

export async function retainStopExecutable(lima, controlRoot) {
  const hash = await fileHash(lima);
  const target = join(controlRoot, 'limactl-stop');
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await copyFile(lima, temporary);
    if ((await fileHash(temporary)) !== hash)
      throw new Error('The Nod computer stop program changed.');
    await chmod(temporary, 0o700);
    await rename(temporary, target);
    return hash;
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function waitFor(operation, { signal, attempts = 240, interval = 250 } = {}) {
  let failure;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (error.code === 'NOD_CONTAINER_STOPPED') throw error;
      failure = error;
    }
    await delay(interval, undefined, { signal });
  }
  throw failure;
}

async function prepare(options, onComputerStart, progress = {}) {
  if (process.platform === 'win32' && process.arch === 'x64') {
    const { prepareWindowsRuntime } = await import('./windows.mjs');
    return prepareWindowsRuntime({ ...options, finishRuntime }, onComputerStart, progress);
  }
  if (!['darwin', 'linux'].includes(process.platform) || !['arm64', 'x64'].includes(process.arch))
    throw new Error('This Nod build requires a Mac or a 64-bit Linux computer.');
  progress.step = 'check';
  if (process.platform === 'linux')
    await access('/dev/kvm', constants.R_OK | constants.W_OK).catch(() => {
      throw Object.assign(
        new Error(
          'Nod needs hardware virtualization for its private computer. Turn on virtualization in your firmware settings and make sure you can use /dev/kvm.',
        ),
        { code: 'NOD_KVM_UNAVAILABLE' },
      );
    });
  const dataRoot = resolve(options.dataRoot || options.root);
  const resourcesPath = resolve(options.resourcesPath || options.resources);
  const onStatus = options.onStatus || options.onProgress || (() => {});
  const signal = options.signal;
  progress.step = 'assets';
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
  const controlRoot = join(dataRoot, 'desktop-runtime');
  await mkdir(controlRoot, { recursive: true, mode: 0o700 });
  const runtimeAssets = await openRuntimeAssets({
    resourcesPath,
    onStatus,
    signal,
    fetch: options.fetch,
    resolveDownloadUrl: options.resolveDownloadUrl,
  });
  let downloading = runtimeAssets.paths.length > 0;
  let waiting;
  const status = (phase, message, stage = 'computer') => {
    if (stage !== 'computer') progress.step = stage;
    const value = { phase, message, stage };
    if (downloading) waiting = value;
    else onStatus(value);
  };
  runtimeAssets.done.then(
    () => {
      downloading = false;
      if (waiting) onStatus(waiting);
    },
    () => {},
  );
  const assets = runtimeAssets.root;
  await Promise.all(
    runtimeAssets.paths.filter((path) => !path.startsWith('images/')).map(runtimeAssets.ready),
  );
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  if (
    manifest.version !== 1 ||
    manifest.platform !== `${process.platform}-${process.arch}` ||
    manifest.guest.file !== 'guest.img' ||
    manifest.dockerGuest.file !== 'docker-guest.tar.gz'
  )
    throw new Error('This Nod computer bundle is incompatible.');
  for (const entry of [manifest.guest, manifest.dockerGuest, ...manifest.images]) {
    if (
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      !/^(guest\.img|docker-guest\.tar\.gz|images\/(workspace|browser|postgres)\.tar\.zst)$/.test(
        entry.file,
      )
    )
      throw new Error('The Nod computer manifest is invalid.');
  }
  const identity = createHash('sha256').update(dataRoot).digest('hex').slice(0, 12);
  const configPath = join(controlRoot, 'state.json');
  const saved = await prepareComputerState(dataRoot, options.database?.pendingMove);
  const { limaHome } = saved;
  await mkdir(limaHome, { recursive: true, mode: 0o700 });
  await chmod(limaHome, 0o700);
  const lima = join(assets, 'lima/bin/limactl');
  const docker = join(assets, 'docker-host/docker/docker');
  const path = [
    join(assets, 'lima/bin'),
    ...(process.platform === 'linux' && process.env.FLATPAK_ID ? ['/app/bin'] : []),
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ].join(delimiter);
  const hostEnvironment = {
    PATH: path,
    HOME: homedir(),
    LIMA_HOME: limaHome,
    LIMA_SSH_PORT_FORWARDER: 'true',
    LANG: 'en_US.UTF-8',
  };
  saved.stopExecutableSha256 = await retainStopExecutable(lima, controlRoot);
  const saveState = async () => {
    const temporaryState = `${configPath}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(temporaryState, JSON.stringify(saved), {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
    await rename(temporaryState, configPath);
  };
  await saveState();
  const vm = 'nod';
  const instance = join(limaHome, vm);
  const dockerSocket = join(limaHome, vm, 'sock/docker.sock');
  const dockerConfig = join(controlRoot, 'docker-config');
  await mkdir(dockerConfig, { recursive: true, mode: 0o700 });
  const dockerEnvironment = {
    ...hostEnvironment,
    DOCKER_HOST: `unix://${dockerSocket}`,
    DOCKER_CONFIG: dockerConfig,
  };
  const runDocker = (args, extra = {}) =>
    execute(docker, args, { env: dockerEnvironment, signal, ...extra });
  const runLima = (args, extra = {}) =>
    execute(lima, args, { env: hostEnvironment, signal, ...extra });
  progress.step = 'check';
  let exists = false;
  try {
    await access(join(limaHome, vm, 'lima.yaml'));
    exists = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (
    exists &&
    process.platform === 'linux' &&
    saved.initializing === undefined &&
    (await guestDiskIsEmpty(join(limaHome, vm, 'disk'), signal))
  ) {
    status('preparing', 'Checking your private computer…');
    if ((await runLima(['list', '--format', '{{.Status}}', vm])).trim() !== 'Stopped') {
      await runLima(['stop', '--tty=false', vm], { timeout: 90_000 });
      if ((await runLima(['list', '--format', '{{.Status}}', vm])).trim() !== 'Stopped')
        throw new Error('Nod could not confirm that its empty private computer stopped.');
    }
    if (await guestDiskIsEmpty(join(limaHome, vm, 'disk'), signal)) {
      saved.initializing = true;
      await saveState();
    }
  }
  if (saved.initializing) {
    progress.step = 'create';
    status('preparing', 'Replacing your unfinished private computer…');
    if (exists) await runLima(['delete', '--force', vm], { timeout: 120_000 });
    else await rm(join(limaHome, vm), { recursive: true, force: true });
    exists = false;
  }
  const lowMemory = totalmem() <= 8 * 1024 ** 3;
  if (!exists) {
    if (!saved.initializing) {
      const entries = await readdir(join(limaHome, vm)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return [];
      });
      if (entries.length)
        throw new Error('The Nod private computer has files but no Lima configuration.');
      await rmdir(join(limaHome, vm)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    progress.step = 'create';
    status('preparing', 'Preparing your private computer…');
    saved.initializing = true;
    await saveState();
    const config = guestConfiguration({
      assets,
      imageDigest: manifest.guest.sha256,
      port: saved.port,
      memory: lowMemory
        ? '2560MiB'
        : Math.max(3, Math.min(6, Math.floor(totalmem() / 1024 ** 3 / 2))),
      cpus: Math.max(2, Math.min(4, hostCpus().length)),
    });
    const configFile = join(controlRoot, 'computer.yaml');
    await writeFile(configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
    await runLima(['create', '--name', vm, '--tty=false', configFile], { timeout: 300_000 });
  } else {
    const vmConfigPath = join(limaHome, vm, 'lima.yaml');
    let config;
    try {
      config = JSON.parse(await readFile(vmConfigPath, 'utf8'));
    } catch {
      throw new Error('The Nod computer configuration needs recovery.');
    }
    if (
      config.mounts?.length !== 1 ||
      config.mounts[0].mountPoint !== '/opt/nod-assets' ||
      config.mounts[0].writable !== false
    )
      throw new Error('The Nod computer has unexpected folder access.');
    const shrinkMemory = lowMemory && ['3GiB', '4GiB'].includes(config.memory);
    const update = config.mounts[0].location !== assets || shrinkMemory;
    const currentStatus = (await runLima(['list', '--format', '{{.Status}}', vm])).trim();
    if (currentStatus === 'Broken' || (update && currentStatus !== 'Stopped')) {
      progress.step = 'update';
      status('preparing', 'Stopping your local computer…');
      await runLima(['stop', currentStatus === 'Broken' ? '--force' : '--tty=false', vm], {
        timeout: 90_000,
      });
      signal?.throwIfAborted();
      await waitFor(
        async () => {
          if (
            (await runLima(['list', '--format', '{{.Status}}', vm], { timeout: 5000 })).trim() !==
            'Stopped'
          )
            throw new Error('Nod could not confirm that its local computer stopped.');
        },
        { signal, attempts: 3, interval: 250 },
      );
    }
    if (update) {
      signal?.throwIfAborted();
      if (shrinkMemory) config.memory = '2560MiB';
      if (config.mounts[0].location !== assets) {
        config.mounts[0].location = assets;
        config.images = [
          {
            location: join(assets, 'guest.img'),
            arch: process.arch === 'x64' ? 'x86_64' : 'aarch64',
            digest: `sha256:${manifest.guest.sha256}`,
          },
        ];
      }
      const temporary = `${vmConfigPath}.${randomBytes(6).toString('hex')}.tmp`;
      await writeFile(temporary, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });
      await rename(temporary, vmConfigPath);
    }
  }
  if (process.platform === 'linux') {
    let hasDisk = false;
    for (const name of ['disk', 'diffdisk']) {
      try {
        await lstat(join(limaHome, vm, name));
        hasDisk = true;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (!hasDisk) {
      if (!saved.initializing) {
        saved.initializing = true;
        await saveState();
      }
      await stageGuestImage(
        join(assets, manifest.guest.file),
        join(limaHome, vm, 'image'),
        manifest.guest.sha256,
        signal,
      );
    }
  }
  progress.step = 'start';
  status('starting', 'Starting your private computer…');
  onComputerStart();
  const engineRetry = new AbortController();
  const restartSignal = signal ? AbortSignal.any([signal, engineRetry.signal]) : engineRetry.signal;
  let retryEngine;
  let restarting;
  let restartFailure;
  let restartAttempts = 0;
  const startEngineRetries = () => {
    if (retryEngine || engineRetry.signal.aborted) return;
    retryEngine = setInterval(() => {
      if (restarting) return;
      if (++restartAttempts > 5) return clearInterval(retryEngine);
      restarting = runLima(['shell', vm, 'sudo', 'bash', '-s'], {
        input: restartFailedEngine,
        signal: restartSignal,
        timeout: 120_000,
      })
        .then(
          () => (restartFailure = undefined),
          (error) => {
            if (!engineRetry.signal.aborted) restartFailure = error;
          },
        )
        .finally(() => (restarting = undefined));
    }, 30_000);
  };
  try {
    await runLima(['start', '--tty=false', vm], {
      timeout: 600_000,
      expect: [
        {
          output: /The essential requirement 1 of \d+ is satisfied/,
          within: 180_000,
          message:
            "Nod's private computer did not finish booting. Its system did not answer within 3 minutes.",
          code: 'NOD_COMPUTER_BOOT_STALLED',
          onMatch: startEngineRetries,
        },
        {
          output: /The optional requirement \d+ of \d+ is satisfied/,
          after: 'NOD_COMPUTER_BOOT_STALLED',
          within: 300_000,
          message:
            "Nod's private computer started, but its container engine was not ready within 5 minutes.",
          code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE',
        },
      ],
    });
  } catch (error) {
    if (error.code === 'NOD_COMPUTER_DOCKER_UNAVAILABLE' && restartFailure)
      error.details = [
        error.details,
        `Restarting the container engine failed: ${restartFailure.details || restartFailure.message}`,
      ]
        .filter(Boolean)
        .join('\n');
    throw error;
  } finally {
    clearInterval(retryEngine);
    engineRetry.abort();
    await restarting?.catch(() => {});
  }
  try {
    await runLima(['shell', vm, 'sudo', 'bash', '-s'], { input: protectGuest });
  } catch (error) {
    signal?.throwIfAborted();
    throw Object.assign(
      new Error('Nod could not apply its container protection. Keep your app data and retry.'),
      { code: 'NOD_COMPUTER_PROTECTION_FAILED', details: error.details || error.stack },
    );
  }
  let swap = false;
  if (lowMemory)
    try {
      swap = !(await runLima(['shell', vm, 'sudo', 'bash', '-s'], { input: guestSwap })).includes(
        'zram-missing',
      );
    } catch (error) {
      signal?.throwIfAborted();
      throw Object.assign(
        new Error(
          'Nod could not turn on compressed memory in its private computer. Keep your app data and retry.',
        ),
        { code: 'NOD_COMPUTER_SWAP_FAILED', details: error.details || error.stack },
      );
    }
  if (saved.initializing !== false) {
    signal?.throwIfAborted();
    saved.initializing = false;
    await saveState();
  }
  if (!options.preserveRuntimeCache) await removeUnmountedRuntimes(assets).catch(() => {});
  const engineCpus = await waitFor(() => runDocker(['info', '--format', '{{.NCPU}}']), {
    signal,
  }).catch((error) => {
    signal?.throwIfAborted();
    throw Object.assign(
      new Error(
        "Nod's private computer started, but its container engine did not answer within a minute.",
      ),
      { code: 'NOD_COMPUTER_DOCKER_UNAVAILABLE', details: error.details || error.stack },
    );
  });
  const prepareImage = async (name, load) => {
    const item = validImage(manifest.images.find((image) => image.name === name));
    if (await imageLoaded(runDocker, item)) return;
    const archive = join(assets, item.file);
    const room = async () =>
      requireSpace(
        instance,
        imageSpace((await stat(archive)).size),
        `to set up its ${name}`,
        options.inspectDisk,
      );
    try {
      await runtimeAssets.ready(item.file);
      if ((await fileHash(archive)) !== item.sha256)
        throw new Error('A Nod computer image is damaged.');
      await room();
    } catch (error) {
      throw Object.assign(error, { step: 'assets' });
    }
    await load(
      (extra) =>
        runLima(
          [
            'shell',
            vm,
            'sudo',
            '/usr/local/bin/docker',
            'load',
            '--input',
            `/opt/nod-assets/${item.file}`,
          ],
          extra,
        ),
      async () => {
        if ((await freeSpace(instance, options.inspectDisk)) < 128 * 1024 ** 2) await room();
      },
    );
    if (!(await imageLoaded(runDocker, item)))
      throw new Error('The loaded Nod image does not match its manifest.');
  };
  return finishRuntime({
    dataRoot,
    resourcesPath,
    assets,
    manifest,
    identity,
    saved,
    save: saveState,
    controlRoot,
    docker,
    path,
    dockerEnvironment,
    runDocker,
    runGuest: (input, extra) => runLima(['shell', vm, 'sudo', 'bash', '-s'], { input, ...extra }),
    signal,
    status,
    prepareImage,
    database: options.database,
    onMoved: options.onMoved,
    onEvent: options.onEvent,
    onNote: options.onNote,
    runtimeReady: runtimeAssets.done,
    engineCpus,
    swap,
  });
}

function validImage(item) {
  if (
    !['workspace', 'browser', 'postgres'].includes(item.name) ||
    !/^sha256:[a-f0-9]{64}$/.test(item.id) ||
    !/^images\/(workspace|browser|postgres)\.tar\.zst$/.test(item.file)
  )
    throw new Error('The Nod computer image is invalid.');
  return item;
}

function computerHome(root, generation) {
  const hash = createHash('sha256').update(root);
  if (generation !== undefined) {
    if (typeof generation !== 'string' || !/^[a-f0-9]{32}$/.test(generation))
      throw new Error('The Nod computer identity changed.');
    hash.update('\0').update(generation);
  }
  return join(homedir(), '.nod-desktop', hash.digest('hex').slice(0, 12));
}

async function readComputerState(root) {
  let state;
  try {
    state = JSON.parse(await readFile(join(root, 'desktop-runtime/state.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('The Nod local computer configuration needs recovery.');
  }
  if (state?.version !== 1 || state.limaHome !== computerHome(root, state.generation))
    throw new Error('The Nod computer identity changed.');
  return state;
}

async function prepareComputerState(root, pendingMove) {
  const saved = await readComputerState(root);
  if (saved) {
    if (
      !Number.isInteger(saved.port) ||
      saved.port < 1 ||
      saved.port > 65535 ||
      (saved.initializing !== undefined && typeof saved.initializing !== 'boolean') ||
      !/^[a-f0-9]{64}$/.test(saved.password)
    )
      throw new Error('The Nod local computer configuration needs recovery.');
    return saved;
  }
  let generation;
  let limaHome = computerHome(root);
  const previous = await lstat(join(limaHome, 'nod')).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previous) {
    if (pendingMove !== false)
      throw new Error(
        'The Nod local computer configuration is missing for an existing private computer.',
      );
    generation = randomBytes(16).toString('hex');
    limaHome = computerHome(root, generation);
    await mkdir(limaHome, { mode: 0o700 });
  }
  return {
    version: 1,
    generation,
    limaHome,
    port: await availablePort(),
    password: randomBytes(32).toString('hex'),
  };
}

const imageLoaded = async (runDocker, { id }) =>
  (await runDocker(['image', 'inspect', '--format', '{{.Id}}', id]).catch(() => '')) === id;

const imageSpace = (bytes) => Math.ceil(bytes * 6.5) + 512 * 1024 ** 2;

export async function preloadRuntimeImages({ dataRoot, assets, signal }) {
  const root = resolve(dataRoot);
  const state = await readComputerState(root);
  if (!state) return;
  const env = {
    PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
    HOME: homedir(),
    DOCKER_HOST: `unix://${join(state.limaHome, 'nod/sock/docker.sock')}`,
    DOCKER_CONFIG: join(root, 'desktop-runtime/docker-config'),
  };
  const runDocker = (args, extra = {}) =>
    execute(join(assets, 'docker-host/docker/docker'), args, { env, signal, ...extra });
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  for (const item of manifest.images.map(validImage)) {
    const installed = await runDocker([
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      item.reference,
    ]).catch(() => '');
    if (installed === item.id) continue;
    if ((await assetHash(join(assets, item.file), signal)) !== item.sha256)
      throw new Error('A Nod computer image is damaged. Reinstall this build.');
    await runDocker(['load', '--input', join(assets, item.file)], { timeout: 600_000 });
  }
}

export async function whileProgressing(
  run,
  measure,
  { signal, idle = 600_000, interval = 15_000, check = async () => {} } = {},
) {
  const finished = new AbortController();
  const stalled = new AbortController();
  let full;
  const watching = (async () => {
    const patience = interval + 30_000;
    let seen;
    let still = 0;
    let last = Date.now();
    while (still < idle) {
      await delay(interval, undefined, { signal: finished.signal });
      full = await check().then(
        () => undefined,
        (error) => error,
      );
      if (full) break;
      const value = await measure({ signal: finished.signal, timeout: 30_000 }).catch(() => seen);
      const now = Date.now();
      still = value === seen ? still + Math.min(now - last, patience) : 0;
      seen = value;
      last = now;
    }
    stalled.abort();
  })().catch(() => {});
  try {
    return await run({
      signal: AbortSignal.any([...(signal ? [signal] : []), stalled.signal]),
      timeout: 3 * 60 * 60_000,
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (!stalled.signal.aborted) throw error;
    if (full) throw full;
    throw Object.assign(new Error('Nod stopped a step that made no progress for 10 minutes.'), {
      name: 'TimeoutError',
      details: error.details,
    });
  } finally {
    finished.abort();
    await watching;
  }
}

async function removeUnmountedRuntimes(assets) {
  const homes = join(homedir(), '.nod-desktop');
  const keep = [];
  for (const name of await readdir(homes)) {
    const config = await readFile(join(homes, name, 'nod/lima.yaml'), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (config) keep.push(...JSON.parse(config).mounts.map((mount) => mount.location));
  }
  await removeUnusedRuntimes({ current: assets, keep });
}

const lines = (output) => [...new Set(output.split('\n').filter(Boolean))];

export async function removeImages(runDocker, keep = []) {
  const unused = lines(await runDocker(['image', 'ls', '--quiet', '--no-trunc'])).filter(
    (id) => !keep.includes(id),
  );
  for (const id of unused)
    await runDocker(['image', 'rm', id], { timeout: 600_000 }).catch(() => {});
  return unused.length;
}

export function computerNames(dataRoot) {
  const root = resolve(dataRoot);
  const identity = createHash('sha256')
    .update(process.platform === 'win32' ? root.toLowerCase() : root)
    .digest('hex')
    .slice(0, 12);
  return {
    workspace: `nod-workspace-${identity}`,
    browser: `nod-browser-${identity}`,
    postgres: `nod-postgres-${identity}`,
  };
}

async function containerRuns(runDocker, names, name) {
  const { reason, ...facts } = await containerFacts(runDocker, names[name], name);
  if (facts.containerState !== 'running')
    throw Object.assign(new Error(`Nod’s ${name} stopped during setup.`), {
      ...facts,
      code: 'NOD_CONTAINER_STOPPED',
      details: `Exit code ${facts.containerExitCode}${facts.outOfMemory ? ', out of memory' : ''}. ${reason}`,
    });
}

async function moveComputerDatabase({
  database,
  names,
  identity,
  volumes,
  saved,
  dockerEnvironment,
  runDocker,
  runContainer,
  signal,
  status,
  lowMemory,
}) {
  const volume = `nod-postgres-${identity}`;
  const kept = saved.keptPaths ?? [];
  if (kept.length && !volumes.includes(volume))
    throw Object.assign(
      new Error(
        `Your saved data is still in an earlier private computer that Nod could not open. Nod kept its disk in ${kept.at(-1)}.`,
      ),
      { code: 'NOD_DATABASE_MOVE_FAILED' },
    );
  const port = process.platform === 'win32' ? await availablePort() : saved.port;
  await runContainer(
    'postgres',
    'control',
    [
      '--publish',
      `127.0.0.1:${process.platform === 'win32' ? port : 54329}:5432`,
      '--memory',
      lowMemory ? '256m' : '512m',
      '--cpus',
      '1',
      '--env',
      'POSTGRES_USER=nod',
      '--env',
      'POSTGRES_DB=nod',
      '--env',
      'POSTGRES_PASSWORD',
      '--volume',
      `${volume}:/var/lib/postgresql/data`,
    ],
    { env: { ...dockerEnvironment, POSTGRES_PASSWORD: saved.password } },
  );
  const source = `postgresql://nod:${saved.password}@127.0.0.1:${port}/nod`;
  try {
    await waitFor(
      async () => {
        await containerRuns(runDocker, names, 'postgres');
        return runDocker([
          'exec',
          names.postgres,
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'nod',
          '-d',
          'nod',
        ]);
      },
      { signal },
    );
    const { default: pg } = await import('pg');
    await waitFor(
      async () => {
        const client = new pg.Client({ connectionString: source, connectionTimeoutMillis: 5000 });
        try {
          await client.connect();
        } finally {
          await client.end().catch(() => {});
        }
      },
      { signal, attempts: 30, interval: 1000 },
    );
    status('starting', 'Moving your saved data to this computer…', 'storage');
    await moveDatabase({
      source,
      target: database.url,
      signal,
      space: database.ensureSpace,
      schema: (section) =>
        runDocker(
          [
            'exec',
            names.postgres,
            'pg_dump',
            '--username',
            'nod',
            '--dbname',
            'nod',
            '--no-owner',
            '--no-privileges',
            `--section=${section}`,
          ],
          { timeout: 300_000 },
        ),
    });
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause.code === 'NOD_DATABASE_STORAGE_FULL') throw cause;
    if (cause.code === '53100')
      throw Object.assign(
        new Error(
          'This computer ran out of disk space while Nod moved your saved data. Your data is unchanged. Free some space. Nod continues by itself.',
          { cause },
        ),
        { code: 'NOD_DATABASE_STORAGE_FULL', drive: 'profile' },
      );
    throw Object.assign(
      new Error(
        'Nod could not move your saved data out of its private computer. Your data is unchanged. Nod tries again by itself.',
      ),
      {
        ...startupErrorFacts(cause),
        code: 'NOD_DATABASE_MOVE_FAILED',
        details: [cause.code, cause.stack || cause.message, cause.details]
          .filter(Boolean)
          .join('\n')
          .replaceAll(saved.password, '[redacted]')
          .replaceAll(database.password, '[redacted]'),
      },
    );
  }
  await database.moved();
  await runDocker(['rm', '--force', names.postgres]).catch(() => {});
}

const networks = {
  control: '172.31.80.0/24',
  workspace: '172.31.81.0/24',
  browser: '172.31.82.0/24',
};

export async function finishRuntime({
  dataRoot,
  resourcesPath,
  assets,
  manifest,
  identity,
  saved,
  save,
  controlRoot,
  docker,
  path,
  dockerEnvironment,
  runDocker,
  runGuest,
  hold,
  signal,
  status,
  prepareImage,
  database,
  onMoved,
  onEvent,
  onNote,
  runtimeReady,
  engineCpus,
  memoryBytes = totalmem(),
  swap = false,
}) {
  const lowMemory = memoryBytes <= 8 * 1024 ** 3;
  const names = computerNames(dataRoot);
  const image = (name) => manifest.images.find((item) => item.name === name).id;
  const wrapperRoot = join(controlRoot, 'bin');
  if (process.platform !== 'win32') {
    await mkdir(wrapperRoot, { recursive: true, mode: 0o700 });
    await writeFile(
      join(wrapperRoot, 'docker'),
      `#!/bin/sh
set -eu
docker=${shellQuote(docker)}
if [ "\${1-}" = exec ]; then
  previous=''
  directory=''
  target=''
  for argument in "$@"; do
    if [ "$previous" = --workdir ]; then directory="$argument"; elif [ -n "$directory" ] && [ -z "$target" ]; then target="$argument"; fi
    previous="$argument"
  done
  if [ "$target" = ${shellQuote(names.workspace)} ]; then
    case "$directory" in
      /workspace/*)
        identity="\${directory#/workspace/}"
        case "$identity" in *[!0-9a-zA-Z_-]*|'') exit 64 ;; esac
        [ "\${#identity}" -le 100 ] || exit 64
        "$docker" exec --user node --workdir /workspace "$target" mkdir -p -- "$directory" >/dev/null
        ;;
    esac
  fi
fi
exec "$docker" "$@"
`,
      { mode: 0o700 },
    );
  }
  const runtime = {
    environment: {
      PATH:
        process.platform === 'win32'
          ? path
          : [wrapperRoot, join(assets, 'docker-host/docker'), path].join(delimiter),
      ...(process.platform === 'win32'
        ? {
            NOD_WSL_DISTRIBUTION: dockerEnvironment.NOD_WSL_DISTRIBUTION,
            TEMP: dockerEnvironment.TEMP,
            TMP: dockerEnvironment.TMP,
          }
        : {}),
      DOCKER_HOST: dockerEnvironment.DOCKER_HOST,
      DOCKER_CONFIG: dockerEnvironment.DOCKER_CONFIG,
      DOCKER_CONTEXT: '',
    },
    check: async (checking) => {
      hold?.();
      const options = { signal: checking, timeout: 30_000 };
      await runGuest('touch /var/lib/docker/.nod-check\n', options);
      const containers = [names.workspace, names.browser];
      const running = await runDocker(
        ['inspect', '--format', '{{.State.Running}}', ...containers],
        options,
      );
      if (!running.includes('false')) return;
      await runGuest(checkNetworks, options);
      await runDocker(['start', ...containers], options);
    },
    close: () => stopRuntime({ dataRoot, resourcesPath }),
  };
  let reload = false;
  const loadImage = (run, check) =>
    whileProgressing(
      run,
      (extra) => runGuest('df --block-size=1M --output=used / | tail -n 1\n', extra),
      { signal, check },
    );
  const runContainer = async (name, role, args, { command = [], ...extra } = {}) => {
    await prepareImage(name, loadImage);
    const network = `nod-${role}-${identity}`;
    await runDocker([
      'network',
      'create',
      '--driver',
      'bridge',
      '--subnet',
      networks[role],
      '--opt',
      `com.docker.network.bridge.name=nod-${role}`,
      '--opt',
      'com.docker.network.bridge.enable_icc=false',
      network,
    ]);
    await runDocker(
      [
        'run',
        '-d',
        '--name',
        names[name],
        '--label',
        'dev.nod.desktop.experiment=true',
        '--network',
        network,
        ...args,
        image(name),
        ...command,
      ],
      extra,
    );
  };
  const answers = (name, command, attempts) =>
    waitFor(
      async () => {
        await containerRuns(runDocker, names, name);
        return runDocker(['exec', '--user', 'node', names[name], ...command]);
      },
      { signal, attempts },
    );
  const startContainers = async () => {
    await runGuest(protectNetworks);
    status('starting', 'Preparing secure storage and tools…', 'storage');
    const containers = lines(await runDocker(['ps', '--all', '--quiet']));
    if (containers.length) {
      await runDocker(['stop', '--time', '20', ...containers]).catch(() => {});
      await runDocker(['rm', '--force', ...containers]);
    }
    await runDocker(['network', 'prune', '--force']);
    const needed = ['workspace', 'browser', ...(database?.pendingMove ? ['postgres'] : [])];
    if (await removeImages(runDocker, reload ? [] : needed.map(image)))
      await runGuest('fstrim / || true\n').catch(() => {});
    const volumes = lines(await runDocker(['volume', 'ls', '--format', '{{.Name}}']));
    if (saved.used && !volumes.includes(`nod-workspace-${identity}`)) {
      saved.notice =
        'The storage of Nod’s private computer was lost. Your workspace files, the tools Nod installed there and your browser sign-ins start empty. Your conversations and settings are kept.';
      saved.used = false;
      await save();
    }
    if (database?.pendingMove) {
      status('starting', 'Opening your saved data…', 'storage');
      await moveComputerDatabase({
        database,
        names,
        identity,
        volumes,
        saved,
        dockerEnvironment,
        runDocker,
        runContainer,
        signal,
        status,
        lowMemory,
      });
      await onMoved?.();
    }
    const cpus =
      Number(engineCpus ?? (await runDocker(['info', '--format', '{{.NCPU}}']))) === 1 ? '1' : '2';
    status('starting', 'Preparing your workspace…', 'workspace');
    await runContainer(
      'workspace',
      'workspace',
      [
        '--init',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges:true',
        '--pids-limit',
        '1024',
        '--memory',
        lowMemory ? '1g' : '2g',
        ...(lowMemory ? ['--memory-swap', '2g'] : []),
        '--cpus',
        cpus,
        '--volume',
        `nod-workspace-${identity}:/workspace`,
        '--volume',
        `nod-tools-${identity}:/home/node`,
        '--entrypoint',
        '/usr/bin/sleep',
      ],
      { command: ['infinity'] },
    );
    status('starting', 'Preparing your browser…', 'browser');
    await runContainer('browser', 'browser', [
      '--init',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--read-only',
      '--pids-limit',
      '768',
      '--memory',
      lowMemory ? (swap ? '1536m' : '1g') : '2g',
      ...(lowMemory && swap ? ['--memory-swap', '3g'] : []),
      '--cpus',
      cpus,
      '--shm-size',
      '256m',
      '--tmpfs',
      `/tmp:size=${lowMemory ? '256m' : '1g'}`,
      '--tmpfs',
      '/home/node:uid=1000,gid=1000,mode=700,size=256m',
      '--volume',
      `nod-browser-${identity}:/data`,
    ]);
    await answers('workspace', ['bash', '-c', 'python3 -I -c pass && node -v'], 4);
    await answers('browser', [
      'node',
      '-e',
      'const s=require("node:net").connect("/data/control.sock");s.on("connect",()=>{s.end();process.exit(0)});s.on("error",(e)=>{console.error("The browser did not answer: "+e.message);process.exit(1)})',
    ]);
  };
  const start = () =>
    startContainers().catch((error) => {
      if (failureReason(error) !== 'no-space' || ownerAction(error)) throw error;
      throw Object.assign(
        new Error('The disk inside Nod’s private computer is full.', { cause: error }),
        { code: 'NOD_GUEST_STORAGE_FULL', details: error.details },
      );
    });
  const repairing = () => status('starting', 'Repairing your private computer…');
  const unusable = ['read-only', 'timeout', 'refused'];
  await withRepairs(
    start,
    [
      {
        name: 'retry',
        when: (error) => repairable(error, signal, 'no-space', 'corrupt', 'read-only', 'timeout'),
        run: () => delay(2_000, undefined, { signal }),
      },
      {
        name: 'image-reload',
        when: (error) =>
          !rebuilt.has(identity) && repairable(error, signal, 'no-space', 'corrupt', ...unusable),
        run: () => {
          repairing();
          reload = true;
        },
      },
      {
        name: 'store-rebuild',
        when: (error) => !rebuilt.has(identity) && repairable(error, signal, ...unusable),
        run: async () => {
          repairing();
          rebuilt.add(identity);
          await runGuest(rebuildStore, { timeout: 1_200_000 }).catch((error) => {
            if (error.exitCode === 65) error.code = 'NOD_COMPUTER_DOCKER_UNAVAILABLE';
            throw error;
          });
        },
      },
    ],
    onEvent,
  ).catch(async (error) => {
    if (names[error.container])
      error.details += `\n${await runGuest(`/usr/local/bin/docker logs --tail 20 ${names[error.container]} 2>&1 | tail -c 2000\n`).catch(() => '')}`;
    throw error;
  });
  rebuilt.delete(identity);
  await runtimeReady;
  const notice = await settleComputer({ saved, save, onNote });
  status('ready', 'Your private computer is ready.', 'ready');
  return { ...runtime, notice };
}

export function prepareRuntime(options) {
  const key = resolve(options.dataRoot);
  if (!preparing.has(key)) {
    let computerMayBeRunning = false;
    const progress = timedProgress();
    preparing.set(
      key,
      prepare(
        options,
        () => {
          computerMayBeRunning = true;
        },
        progress,
      )
        .catch(async (error) => {
          if (error && typeof error === 'object') error.step ??= progress.step;
          progress.step = undefined;
          if (computerMayBeRunning) {
            try {
              await stopRuntime({
                ...options,
                force: !progress.answered && !options.signal?.aborted,
              });
            } catch (cleanupError) {
              throw Object.assign(
                new AggregateError(
                  [error, cleanupError],
                  `${error.message} ${cleanupError.message}`,
                  { cause: cleanupError },
                ),
                {
                  code: error.code,
                  step: error.step,
                  details: [
                    error.stack || error.message,
                    error.details,
                    cleanupError.stack || cleanupError.message,
                    cleanupError.details,
                  ]
                    .filter(Boolean)
                    .join('\n'),
                },
              );
            }
          }
          throw error;
        })
        .finally(() => {
          preparing.delete(key);
          progress.step = undefined;
          options.onEvent?.({ event: 'runtime_steps', steps: progress.steps });
        }),
    );
  }
  return preparing.get(key);
}

function timedProgress() {
  const steps = {};
  let step;
  let since = Date.now();
  return {
    get step() {
      return step;
    },
    set step(value) {
      const now = Date.now();
      if (step) steps[step] = (steps[step] ?? 0) + Math.max(0, now - since);
      since = now;
      step = value;
    },
    steps,
  };
}

export async function replaceComputer({ dataRoot }) {
  const configPath = join(dataRoot, 'desktop-runtime', 'state.json');
  let saved;
  try {
    saved = JSON.parse(await readFile(configPath, 'utf8'));
  } catch {
    throw new Error('The Nod local computer configuration needs recovery.');
  }
  if (saved?.version !== 1) throw new Error('The Nod local computer configuration needs recovery.');
  saved.initializing = true;
  const temporary = `${configPath}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(saved), { mode: 0o600, flag: 'wx', flush: true });
    await rename(temporary, configPath);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function removeProfile(options) {
  const dataRoot = resolve(options.dataRoot || options.root);
  if (process.platform === 'win32') {
    const { removeWindowsComputer } = await import('./windows.mjs');
    await removeWindowsComputer(dataRoot);
    return rm(dataRoot, { recursive: true, force: true });
  }
  const state = await readComputerState(dataRoot);
  if (!state) return rm(dataRoot, { recursive: true, force: true });
  const homes = join(homedir(), '.nod-desktop');
  const { limaHome } = state;
  const assets = await findRuntimeAssets({
    resourcesPath: resolve(options.resourcesPath || options.resources),
  });
  const exists = await access(join(limaHome, 'nod/lima.yaml')).then(
    () => true,
    () => false,
  );
  if (assets && exists)
    await execute(join(assets, 'lima/bin/limactl'), ['delete', '--force', 'nod'], {
      env: {
        PATH: [join(assets, 'lima/bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
        HOME: homedir(),
        LIMA_HOME: limaHome,
      },
      timeout: 120_000,
    });
  await rm(limaHome, { recursive: true, force: true });
  await rm(dataRoot, { recursive: true, force: true });
  await rmdir(homes).catch(() => {});
}

export async function stopRuntime(options) {
  if (process.platform === 'win32') {
    const { stopWindowsRuntime } = await import('./windows.mjs');
    return stopWindowsRuntime(options);
  }
  const dataRoot = resolve(options.dataRoot || options.root);
  const resourcesPath = resolve(options.resourcesPath || options.resources);
  try {
    const state = await readComputerState(dataRoot);
    if (!state) return;
    const expected = state.limaHome;
    const exists = await access(join(expected, 'nod/lima.yaml')).then(
      () => true,
      (error) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      },
    );
    if (!exists) return;
    let lima = join(dataRoot, 'desktop-runtime/limactl-stop');
    if (
      !/^[a-f0-9]{64}$/.test(state.stopExecutableSha256) ||
      (await fileHash(lima).catch(() => undefined)) !== state.stopExecutableSha256
    ) {
      const assets = await findRuntimeAssets({ resourcesPath });
      if (!assets) throw new Error('Nod could not find its local computer runtime.');
      lima = join(assets, 'lima/bin/limactl');
    }
    const env = {
      PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter),
      HOME: homedir(),
      LIMA_HOME: expected,
      LIMA_SSH_PORT_FORWARDER: 'true',
    };
    const listed = () =>
      execute(lima, ['list', '--format', '{{.Status}}', 'nod'], { env, timeout: 5000 });
    await execute(lima, ['stop', '--tty=false', 'nod'], { env, timeout: 90_000 }).catch(() => {});
    let forced;
    if ((await listed().catch(() => undefined)) !== 'Stopped')
      await execute(lima, ['stop', '--force', 'nod'], { env, timeout: 30_000 }).catch((error) => {
        forced = error;
      });
    await waitFor(
      async () => {
        if ((await listed()) !== 'Stopped')
          throw new Error('The Nod computer is still running.', { cause: forced });
      },
      { attempts: 3, interval: 250 },
    );
  } catch (cause) {
    throw Object.assign(
      new Error(
        'Nod could not confirm that its private computer stopped. Try again before quitting.',
        { cause },
      ),
      {
        code: 'NOD_RUNTIME_STOP_FAILED',
        details: [cause.stack || cause.message, cause.details].filter(Boolean).join('\n'),
      },
    );
  }
}
