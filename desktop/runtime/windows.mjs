import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
  access,
  lstat,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { assetHash, resumableDownload } from './assets.mjs';
import { execute } from './commands.mjs';
import { failureReason } from '../../src/shared/failures.mjs';
import { rebuildStore } from './guest-config.mjs';
import { startupWslCode } from '../../src/shared/startup-feedback-facts.mjs';

const holders = new Map();
const distributionName = (root) =>
  `nod-${createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 12)}`;
const generatedComputerPath = (path, distribution) =>
  typeof path === 'string' &&
  isAbsolute(path) &&
  resolve(path) === path &&
  new RegExp(`^${distribution}-[a-zA-Z0-9]{6}$`).test(basename(path));
export const windowsPublisher = Object.freeze({
  name: 'n8n GmbH',
  profile: '1.3.6.1.4.1.311.97.516399124.569093350.771684794.174905458',
});

export function windowsEnvironment() {
  const environment = Object.fromEntries(
    [
      'SYSTEMROOT',
      'USERPROFILE',
      'LOCALAPPDATA',
      'TEMP',
      'TMP',
      'PSModuleAnalysisCachePath',
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
  );
  if (!environment.SYSTEMROOT) throw new Error('Nod could not find the Windows system folder.');
  environment.PATH = join(environment.SYSTEMROOT, 'System32');
  return environment;
}

export async function protectWindowsProfile(root, resourcesPath) {
  await mkdir(root, { recursive: true });
  if ((await lstat(root)).isSymbolicLink()) throw new Error('The Nod profile cannot be a link.');
  const env = { ...windowsEnvironment(), NOD_PROFILE_PATH: root };
  await execute(
    join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(resourcesPath, 'desktop/runtime/protect-profile.ps1'),
    ],
    { env },
  );
}

async function readComputerState(path, distribution) {
  let saved;
  try {
    saved = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return;
    throw error;
  }
  if (
    saved?.version === 1 &&
    saved.distribution === distribution &&
    (saved.initializing === undefined || typeof saved.initializing === 'boolean') &&
    (saved.computerPath === undefined ||
      (typeof saved.computerPath === 'string' && isAbsolute(saved.computerPath))) &&
    /^[a-f0-9]{64}$/.test(saved.password)
  )
    return saved;
}

async function removeStaging(saved, distribution) {
  const folder = saved?.staging;
  if (!generatedComputerPath(folder, `${distribution}-extract`)) return;
  try {
    if ((await lstat(folder)).isDirectory()) {
      await rm(join(folder, 'guest.tar'), { force: true });
      await rmdir(folder);
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error;
  }
  delete saved.staging;
}

const wslAdvice = {
  HCS_E_HYPERV_NOT_INSTALLED:
    'WSL is installed, but Windows can’t start virtual machines. Turn on virtualization in your PC’s firmware (BIOS or UEFI) settings and the Virtual Machine Platform Windows feature. If Windows runs in a virtual machine, turn on nested virtualization for it. Then restart your PC.',
  HCS_E_SERVICE_NOT_AVAILABLE:
    'WSL is installed, but Windows can’t start its virtual machine. Restart your PC. If that doesn’t help, check that the Virtual Machine Platform Windows feature is on and that the Hyper-V Host Compute Service (vmcompute) can start.',
  ERROR_SERVICE_DISABLED:
    'The Windows Subsystem for Linux service (WslService) is turned off. Open Services in Windows and set it to Manual.',
};

async function runWsl(wsl, args, options) {
  try {
    return await execute(wsl, args, options);
  } catch (error) {
    options.signal?.throwIfAborted();
    const details = error.details ?? '';
    const wslCode = startupWslCode(details.match(/\bWsl\/(?:\w+\/)*(\w+)\b/)?.[1]);
    if (wslCode) error.wslCode = wslCode;
    const explain = (message, code) =>
      Object.assign(error, { message: `${message} ${error.message}` }, code && { code });
    const inGuest = args[0] === '--distribution' && !/\/CreateVm\//.test(details);
    if (!inGuest && failureReason(error) === 'timeout')
      explain(
        'WSL did not answer in time. Nod tries again by itself. If this continues, restart your PC.',
        'NOD_WSL_FAILED',
      );
    else if (
      (error.exitCode === 50 && !inGuest) ||
      error.errno === 'ENOENT' ||
      ['WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED', '0x8007019e'].includes(wslCode)
    )
      explain('Nod needs WSL 2, which isn’t installed on this PC.', 'NOD_WSL_REQUIRED');
    else if (wslAdvice[wslCode]) explain(wslAdvice[wslCode], 'NOD_WSL_FAILED');
    else if (wslCode === 'ERROR_SHARING_VIOLATION')
      explain(
        'Another program, such as a backup or a virus scan, has the disk of Nod’s private computer open. Nod continues by itself once that program is done.',
      );
    else if (/\bWsl\/CallMsi\//.test(details))
      explain(
        'Windows could not finish installing or updating WSL. A device policy or missing administrator rights can cause this. Select Install WSL to try it as an administrator, or ask whoever manages this PC.',
        'NOD_WSL_FAILED',
      );
    else if (/^--(?:status|list)$/.test(args[0]) || /\/CreateVm\//.test(details))
      explain(
        'WSL is installed but doesn’t work. Select Install WSL to repair it.',
        'NOD_WSL_FAILED',
      );
    throw error;
  }
}

async function distributions(wsl, env, signal) {
  const list = async (...scope) =>
    (await runWsl(wsl, ['--list', '--quiet', ...scope], { env, signal }))
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean);
  const ready = await list();
  return { ready, registered: [...new Set([...ready, ...(await list('--all'))])] };
}

export async function installWsl({ signal, update = false } = {}) {
  const env = windowsEnvironment();
  const folder = await mkdtemp(join(tmpdir(), 'nod-wsl-'));
  const log = join(folder, 'install.log');
  try {
    await execute(
      join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$ErrorActionPreference='Stop'; $system = Join-Path $env:SYSTEMROOT 'System32'; try { $p=Start-Process -FilePath (Join-Path $system 'cmd.exe') -ArgumentList ('/d /s /c ""' + (Join-Path $system 'wsl.exe') + '" ${update ? '--update' : '--install --no-distribution'} --web-download > "' + $env:NOD_WSL_LOG + '" 2>&1"') -Verb RunAs -WindowStyle Hidden -Wait -PassThru } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1223 }; exit $p.ExitCode`,
      ],
      { env: { ...env, NOD_WSL_LOG: log }, signal, timeout: 1_200_000 },
    );
  } catch (error) {
    const output = await readFile(log).catch(() => Buffer.alloc(0));
    const text = output.toString(output.includes(0) ? 'utf16le' : 'utf8').replace(/\s+/g, ' ');
    throw text.trim()
      ? Object.assign(error, {
          message: `Windows could not install WSL (${error.exitCode}). ${text.trim().slice(-500)}`,
          details: text.trim(),
        })
      : error;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

async function download(
  { url, bytes, sha256 },
  path,
  { signal, fetch, onProgress = () => {}, stallTimeout = 5 * 60_000 },
) {
  signal?.throwIfAborted();
  const saved = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (saved?.isFile() && saved.size === bytes) {
    if ((await assetHash(path, signal)) === sha256) {
      onProgress(1);
      return;
    }
    await rm(path, { force: true });
  }
  const stalled = new AbortController();
  const downloadSignal = AbortSignal.any([...(signal ? [signal] : []), stalled.signal]);
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => stalled.abort(new Error('The Nod download stopped receiving data.')),
      stallTimeout,
    );
    timer.unref?.();
  };
  const { secondsLeft, stream, interrupted } = await resumableDownload(url, path, {
    bytes,
    fetch,
    signal: downloadSignal,
    onData: alive,
  });
  const hash = createHash('sha256');
  let received = 0;
  let reported = 0;
  const check = new Writable({
    write(chunk, encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      if (Date.now() - reported > 250) {
        reported = Date.now();
        onProgress(received / bytes, secondsLeft(received));
      }
      callback(received > bytes ? new Error('The Nod download is larger than expected.') : null);
    },
  });
  try {
    alive();
    await pipeline(stream, check, { signal: downloadSignal });
    if (received !== bytes || hash.digest('hex') !== sha256)
      throw new Error('The Nod download failed its integrity check. Try again.');
  } catch (error) {
    if (!interrupted()) await rm(path, { force: true });
    if (stalled.signal.aborted) throw stalled.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function unsignedWindowsFiles(files, { release = false, signal } = {}) {
  const env = {
    ...windowsEnvironment(),
    NOD_PUBLISHER: windowsPublisher.name,
    NOD_PUBLISHER_PROFILE: windowsPublisher.profile,
    NOD_RELEASE: release ? '1' : '0',
  };
  const unsigned = [];
  for (let index = 0; index < files.length; index += 50) {
    const output = await execute(
      join(env.SYSTEMROOT, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; foreach ($file in (ConvertFrom-Json $env:NOD_SIGNED_FILES)) { $signature = Get-AuthenticodeSignature -LiteralPath $file; $certificate = $signature.SignerCertificate; $valid = $signature.Status -eq 'Valid'; $ours = $valid -and $certificate.GetNameInfo('SimpleName', $false) -eq $env:NOD_PUBLISHER -and @($certificate.EnhancedKeyUsageList.ObjectId) -contains $env:NOD_PUBLISHER_PROFILE -and ($env:NOD_RELEASE -ne '1' -or $signature.TimeStamperCertificate); $windows = $valid -and $env:NOD_RELEASE -eq '1' -and $signature.SignatureType -eq 'Catalog' -and $certificate.Subject -like '*, O=Microsoft Corporation,*'; if (-not ($ours -or $windows)) { \"$file ($($signature.Status), $($signature.SignatureType), $($certificate.Subject))\" } }",
      ],
      {
        env: { ...env, NOD_SIGNED_FILES: JSON.stringify(files.slice(index, index + 50)) },
        signal,
        timeout: 300_000,
      },
    );
    unsigned.push(...output.split(/\r?\n/).filter(Boolean));
  }
  return unsigned;
}

export async function stageWindowsUpdate(
  candidate,
  {
    directory,
    resourcesPath,
    signal,
    fetch,
    includeRuntime = true,
    onProgress = () => {},
    unsigned = unsignedWindowsFiles,
    stallTimeout,
  },
) {
  if (
    !/^\d+\.\d+\.\d+$/.test(candidate?.version) ||
    candidate.installer?.file !== 'nod-Setup-x64.exe' ||
    candidate.runtime?.file !== 'nod-Runtime-win32-x64.tar.gz' ||
    [candidate.installer, candidate.runtime].some(
      (file) =>
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 1 ||
        file.bytes > 8 * 1024 ** 3 ||
        !/^[a-f0-9]{64}$/.test(file.sha256),
    )
  )
    throw new Error('The Nod update is invalid.');
  const target = join(directory, candidate.version);
  await mkdir(target, { recursive: true });
  for (const name of await readdir(directory))
    if (/^\d+\.\d+\.\d+$/.test(name) && name !== candidate.version)
      await rm(join(directory, name), { recursive: true, force: true });
  const files = [candidate.installer];
  if (includeRuntime) {
    const installed = JSON.parse(
      await readFile(join(resourcesPath, 'windows-runtime/manifest.json'), 'utf8').catch(
        () => '{}',
      ),
    );
    if (installed.guest?.sha256 !== candidate.runtime.sha256) files.unshift(candidate.runtime);
  }
  if (files.length === 1) await rm(join(target, candidate.runtime.file), { force: true });
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  let done = 0;
  for (const file of files) {
    await download(file, join(target, file.file), {
      signal,
      fetch,
      stallTimeout,
      onProgress: (progress) => onProgress((done + progress * file.bytes) / total),
    });
    done += file.bytes;
    onProgress(done / total);
  }
  if ((await unsigned([join(target, candidate.installer.file)], { signal })).length) {
    await rm(join(target, candidate.installer.file), { force: true });
    throw new Error(`The Nod update is not signed by ${windowsPublisher.name}.`);
  }
  return target;
}

export async function prepareWindowsRuntime(options, onComputerStart, progress = {}) {
  progress.step = 'wsl';
  try {
    return await prepareWindows(options, onComputerStart, progress);
  } catch (error) {
    throw Object.assign(error, { step: error.step ?? progress.step });
  }
}

async function prepareWindows(options, onComputerStart, progress) {
  const dataRoot = resolve(options.dataRoot || options.root);
  const resourcesPath = resolve(options.resourcesPath || options.resources);
  const signal = options.signal;
  const onStatus = options.onStatus || options.onProgress || (() => {});
  const status = (value) => onStatus({ stage: 'computer', ...value });
  const hostEnvironment = windowsEnvironment();
  const wsl = join(hostEnvironment.SYSTEMROOT, 'System32/wsl.exe');
  const host = (args, extra) =>
    runWsl(wsl, args, { env: hostEnvironment, signal, timeout: 300_000, ...extra });
  await host(['--status']);
  progress.step = 'profile';
  await protectWindowsProfile(dataRoot, resourcesPath);
  progress.step = 'assets';
  const controlRoot = join(dataRoot, 'desktop-runtime');
  await mkdir(controlRoot, { recursive: true });
  const assets = join(resourcesPath, 'windows-runtime');
  const manifest = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
  if (
    manifest.version !== 1 ||
    manifest.platform !== 'win32-x64' ||
    !/^[a-f0-9]{64}$/.test(manifest.guest?.sha256) ||
    manifest.guest.file !== 'guest.tar.gz' ||
    !Number.isSafeInteger(manifest.guest.bytes) ||
    manifest.guest.bytes < 1 ||
    manifest.guest.bytes > 8 * 1024 ** 3 ||
    !Number.isSafeInteger(manifest.guest.expandedBytes) ||
    manifest.guest.expandedBytes < manifest.guest.bytes ||
    manifest.guest.expandedBytes > 12 * 1024 ** 3 ||
    !Array.isArray(manifest.images) ||
    manifest.images.length !== 3 ||
    new Set(manifest.images.map((image) => image.name)).size !== 3 ||
    manifest.images.some(
      (image) =>
        !['workspace', 'browser', 'postgres'].includes(image.name) ||
        !/^sha256:[a-f0-9]{64}$/.test(image.id) ||
        !Number.isSafeInteger(image.size) ||
        image.size < 1 ||
        image.size > 24 * 1024 ** 3,
    )
  )
    throw new Error('The Windows runtime is incompatible. Reinstall Nod.');
  if (
    manifest.transport?.file !== 'bin/docker.exe' ||
    !/^[a-f0-9]{64}$/.test(manifest.transport.sha256)
  )
    throw new Error('The Windows transport manifest is invalid.');
  const transportHash = createHash('sha256');
  for await (const bytes of createReadStream(join(assets, manifest.transport.file), { signal }))
    transportHash.update(bytes);
  if (transportHash.digest('hex') !== manifest.transport.sha256)
    throw new Error('The Windows transport failed its integrity check.');
  const distribution = distributionName(dataRoot);
  const configPath = join(controlRoot, 'state.json');
  let saved = await readComputerState(configPath, distribution);
  await removeStaging(saved, distribution);
  progress.step = 'wsl';
  const { ready, registered } = await distributions(wsl, hostEnvironment, signal);
  const finished = saved !== undefined && saved.initializing !== true;
  let existing = finished && ready.includes(distribution);
  if (registered.includes(distribution) && !existing)
    await host(['--unregister', distribution], { timeout: 300_000 });
  else if (finished && !existing)
    existing = await execute(
      wsl,
      [
        '--import-in-place',
        distribution,
        join(saved.computerPath ?? join(controlRoot, 'wsl'), 'ext4.vhdx'),
      ],
      { env: hostEnvironment, signal, timeout: 300_000 },
    ).then(
      () => true,
      (error) => {
        signal?.throwIfAborted();
        status({
          phase: 'installing',
          message: `Nod could not reopen its private computer, so it is setting up a new one. The old disk was kept. ${error.message}`,
        });
        return false;
      },
    );
  if (saved?.initializing === true && generatedComputerPath(saved.computerPath, distribution))
    await rm(saved.computerPath, { recursive: true, force: true });
  progress.step = 'assets';
  saved ??= {
    version: 1,
    distribution,
    password: randomBytes(32).toString('hex'),
    guest: manifest.guest.sha256,
  };
  saved.initializing = !existing;
  const computerPath = existing
    ? (saved.computerPath ?? controlRoot)
    : options.computerDirectory
      ? resolve(options.computerDirectory)
      : controlRoot;
  const guestArgs = ['--distribution', distribution, '--user', 'root', '--exec'];
  const guest = (command, extra) => host([...guestArgs, ...command], extra);
  const temporaryState = `${configPath}.${randomBytes(6).toString('hex')}.tmp`;
  const save = async () => {
    await writeFile(temporaryState, JSON.stringify(saved), { flag: 'wx' });
    await rename(temporaryState, configPath);
  };
  await save();
  onComputerStart();
  if (!existing || saved.guest !== manifest.guest.sha256) {
    status({ phase: 'installing', message: 'Installing your private computer…' });
    const placed = join(assets, manifest.guest.file);
    const present = await stat(placed).then(
      async (file) =>
        file.size === manifest.guest.bytes &&
        (await assetHash(placed, signal)) === manifest.guest.sha256,
      () => false,
    );
    if (!present) await rm(placed, { force: true });
    const archiveName = `guest-${manifest.guest.sha256.slice(0, 12)}.tar.gz`;
    for (const name of await readdir(controlRoot))
      if (/^guest-[a-f0-9]{12}\.tar\.gz$/.test(name) && name !== archiveName)
        await rm(join(controlRoot, name), { force: true });
    const archive = present ? placed : join(controlRoot, archiveName);
    const partial = present ? 0 : ((await stat(archive).catch(() => undefined))?.size ?? 0);
    const elsewhere = computerPath !== controlRoot;
    if (elsewhere && !existing) await mkdir(computerPath, { recursive: true });
    const free = async (path) => {
      const space = await (options.inspectDisk ?? statfs)(path);
      return {
        bytes: Number(space.bavail) * Number(space.bsize),
        device: space.dev ?? (await stat(path)).dev,
      };
    };
    const computer =
      manifest.guest.expandedBytes +
      manifest.images.reduce((bytes, image) => bytes + image.size, 0);
    const reserve = 2 * 1024 ** 3;
    const downloadBytes = present ? 0 : Math.max(0, manifest.guest.bytes - partial);
    const sourceSpace = await free(controlRoot);
    const targetSpace = elsewhere ? await free(computerPath) : sourceSpace;
    const separateDrive = sourceSpace.device !== targetSpace.device;
    const extractOnTarget =
      separateDrive && sourceSpace.bytes < reserve + downloadBytes + manifest.guest.expandedBytes;
    const sourceNeeded =
      reserve +
      downloadBytes +
      (extractOnTarget ? 0 : manifest.guest.expandedBytes) +
      (separateDrive ? 0 : computer);
    const targetNeeded = reserve + computer + (extractOnTarget ? manifest.guest.expandedBytes : 0);
    if (sourceSpace.bytes < sourceNeeded || (separateDrive && targetSpace.bytes < targetNeeded))
      throw Object.assign(
        new Error(
          existing
            ? 'Nod needs more free disk space to prepare its private computer. Free space, then select Try again.'
            : 'Nod needs more free disk space to prepare its private computer. Free space, or select Choose folder to keep the private computer on another drive.',
        ),
        existing ? {} : { code: 'NOD_COMPUTER_STORAGE_FULL' },
      );
    if (extractOnTarget)
      saved.staging = await mkdtemp(join(computerPath, `${distribution}-extract-`));
    const image = join(extractOnTarget ? saved.staging : controlRoot, 'guest.tar');
    try {
      if (extractOnTarget) {
        await protectWindowsProfile(saved.staging, resourcesPath);
        await save();
      }
      if (!present) {
        if (!options.resolveDownloadUrl)
          throw new Error(
            'Put nod-Runtime-win32-x64.tar.gz next to nod-Setup-x64.exe, then run the installer again.',
          );
        const message = 'Downloading your private computer…';
        progress.step = 'download';
        status({ phase: 'downloading', message, progress: 0 });
        await download(
          { ...manifest.guest, url: await options.resolveDownloadUrl(manifest, signal) },
          archive,
          {
            signal,
            fetch: options.fetch,
            onProgress: (progress, secondsLeft) =>
              status({ phase: 'downloading', message, progress, secondsLeft }),
          },
        );
        status({ phase: 'installing', message: 'Installing your private computer…' });
      }
      progress.step = 'extract';
      let expanded = 0;
      const gunzip = createGunzip();
      gunzip.on('data', (bytes) => {
        expanded += bytes.length;
        if (expanded > manifest.guest.expandedBytes)
          gunzip.destroy(new Error('The Windows computer image is too large.'));
      });
      await pipeline(createReadStream(archive), gunzip, createWriteStream(image), { signal });
      if (expanded !== manifest.guest.expandedBytes)
        throw new Error('The Windows computer image has an unexpected size.');
      if (!existing) {
        progress.step = 'import';
        await mkdir(computerPath, { recursive: true });
        saved.initializing = true;
        saved.computerPath = await mkdtemp(join(computerPath, `${distribution}-`));
        if (elsewhere) await protectWindowsProfile(saved.computerPath, resourcesPath);
        await save();
        await host(['--import', distribution, saved.computerPath, image, '--version', '2'], {
          timeout: 1_200_000,
        });
        saved.initializing = false;
      } else {
        progress.step = 'update';
        if ((await guest(['/bin/cat', '/var/lib/nod/identity'])) !== distribution.slice(4))
          throw new Error('The Nod computer identity changed.');
        await guest(
          [
            '/bin/tar',
            '-xf',
            '-',
            '-C',
            '/',
            'opt/nod-assets',
            'usr/local/lib/nod/windows-guest.py',
          ],
          { timeout: 900_000, input: createReadStream(image) },
        );
      }
      saved.guest = manifest.guest.sha256;
      await save();
      await rm(archive, { force: true });
    } catch (error) {
      if (!existing && (error.wslCode === 'ERROR_DISK_FULL' || error.code === 'ENOSPC')) {
        error.code = 'NOD_COMPUTER_STORAGE_FULL';
        error.message = `Nod ran out of disk space. Free space or choose another drive for the private computer. ${error.message}`;
      }
      throw error;
    } finally {
      if (extractOnTarget) await removeStaging(saved, distribution);
      else await rm(image, { force: true });
    }
    if (extractOnTarget) await save();
  }
  progress.step = 'start';
  status({ phase: 'starting', message: 'Starting your private computer…' });
  const runGuest = (input, extra) => guest(['/bin/bash', '-s'], { input, ...extra });
  await guest(['/usr/bin/python3', '/usr/local/lib/nod/windows-guest.py', 'start'], {
    input: JSON.stringify({ identity: distribution.slice(4) }),
    timeout: 900_000,
  }).catch(async (error) => {
    if (signal?.aborted || !error.details?.includes('Docker did not start')) throw error;
    error.code = 'NOD_COMPUTER_DOCKER_UNAVAILABLE';
    if (['read-only', 'out-of-memory'].includes(failureReason(error))) throw error;
    status({ phase: 'starting', message: 'Repairing your private computer…' });
    await runGuest(rebuildStore, { timeout: 1_200_000 }).catch((cause) => {
      signal?.throwIfAborted();
      throw Object.assign(error, { cause });
    });
  });
  const hold = () => {
    if (holders.has(distribution)) return;
    const holder = spawnDistributionHolder(wsl, guestArgs, hostEnvironment);
    holder.on('exit', () => {
      if (holders.get(distribution) !== holder) return;
      holders.delete(distribution);
      options.onLost?.('holder-exit');
    });
    holders.set(distribution, holder);
  };
  hold();
  const docker = join(assets, 'bin/docker.exe');
  await access(docker);
  const dockerEnvironment = {
    ...hostEnvironment,
    TEMP: join(controlRoot, 'temp'),
    TMP: join(controlRoot, 'temp'),
    NOD_WSL_DISTRIBUTION: distribution,
    DOCKER_CONFIG: join(controlRoot, 'docker-config'),
    DOCKER_HOST: '',
    DOCKER_CONTEXT: '',
  };
  await mkdir(dockerEnvironment.TEMP, { recursive: true });
  await mkdir(dockerEnvironment.DOCKER_CONFIG, { recursive: true });
  if (typeof options.finishRuntime !== 'function')
    throw new Error('Nod runtime finisher is unavailable.');
  return options.finishRuntime({
    dataRoot,
    resourcesPath,
    assets,
    manifest,
    identity: distribution.slice(4),
    saved,
    controlRoot,
    docker,
    path: `${join(assets, 'bin')};${hostEnvironment.PATH}`,
    dockerEnvironment,
    runDocker: (args, extra = {}) =>
      execute(docker, args, { env: dockerEnvironment, signal, ...extra }),
    runGuest,
    hold,
    signal,
    status: (phase, message, stage) => {
      if (stage) progress.step = stage;
      status({ phase, message, stage });
    },
    prepareImage: (name, load) =>
      load((extra) =>
        guest(['/usr/bin/python3', '/usr/local/lib/nod/windows-guest.py', 'image'], {
          input: JSON.stringify({ identity: distribution.slice(4), name }),
          ...extra,
        }),
      ),
    database: options.database,
    onMoved: options.onMoved,
    onEvent: options.onEvent,
  });
}

export async function stopWindowsRuntime(options) {
  const dataRoot = resolve(options.dataRoot || options.root);
  const distribution = distributionName(dataRoot);
  const env = windowsEnvironment();
  const wsl = join(env.SYSTEMROOT, 'System32/wsl.exe');
  try {
    await stat(join(dataRoot, 'desktop-runtime/state.json'));
    if ((await distributions(wsl, env)).ready.includes(distribution)) {
      await execute(
        wsl,
        [
          '--distribution',
          distribution,
          '--user',
          'root',
          '--exec',
          '/usr/local/bin/docker',
          'stop',
          '--time',
          '20',
          ...['workspace', 'browser', 'postgres'].map(
            (role) => `nod-${role}-${distribution.slice(4)}`,
          ),
        ],
        { env, timeout: 90_000 },
      ).catch(() => {});
      await execute(wsl, ['--terminate', distribution], { env, timeout: 90_000 });
    }
    const holder = holders.get(distribution);
    holder?.stdin?.end();
    holder?.kill();
    holders.delete(distribution);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw Object.assign(
      new Error(
        'Nod could not confirm that its private computer stopped. Try again before quitting.',
        { cause: error },
      ),
      { code: 'NOD_RUNTIME_STOP_FAILED' },
    );
  }
}

export async function removeWindowsComputer(dataRoot) {
  const distribution = distributionName(dataRoot);
  const env = windowsEnvironment();
  const wsl = join(env.SYSTEMROOT, 'System32/wsl.exe');
  const saved = await readComputerState(join(dataRoot, 'desktop-runtime/state.json'), distribution);
  await removeStaging(saved, distribution);
  const listed = await distributions(wsl, env);
  if (listed.registered.includes(distribution))
    await execute(wsl, ['--unregister', distribution], { env, timeout: 300_000 });
  if (
    saved?.distribution === distribution &&
    typeof saved.computerPath === 'string' &&
    (basename(saved.computerPath) === distribution ||
      generatedComputerPath(saved.computerPath, distribution))
  )
    await rm(saved.computerPath, { recursive: true, force: true });
}

export function spawnDistributionHolder(wsl, guestArgs, env, spawnFn = spawn) {
  const holder = spawnFn(wsl, [...guestArgs, '/bin/cat'], {
    env,
    stdio: ['pipe', 'ignore', 'ignore'],
    windowsHide: true,
  });
  holder.on('error', () => {});
  holder.stdin?.on('error', () => {});
  holder.unref?.();
  return holder;
}
