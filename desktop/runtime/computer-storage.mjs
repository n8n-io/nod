import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, open, realpath, rm, stat, statfs } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const MINIMUM_COMPUTER_STORAGE_BYTES = 20 * 1024 ** 3;
const LIMA_SOCKET_SUFFIX = 56;

function isWithin(parent, child) {
  const path = relative(parent, child);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

const networkShare = (path) => /^\\\\(?![?.]\\)/.test(path);

export function computerIdentity(dataRoot) {
  return createHash('sha256').update(resolve(dataRoot)).digest('hex').slice(0, 12);
}

export function computerStoragePath(dataRoot, computerDirectory, { home = homedir() } = {}) {
  return join(
    computerDirectory ? resolve(computerDirectory) : home,
    '.nod-desktop',
    computerIdentity(dataRoot),
  );
}

export async function assertComputerStoragePathSafe(
  dataRoot,
  computerDirectory,
  { home = homedir() } = {},
) {
  const profile = computerStoragePath(dataRoot, computerDirectory, { home });
  for (const path of [join(profile, '..'), profile, join(profile, 'nod')]) {
    let metadata;
    try {
      metadata = await lstat(path);
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw new Error(`Nod cannot inspect its private-computer folder "${path}": ${error.message}`);
    }
    if (metadata.isSymbolicLink() || !metadata.isDirectory())
      throw new Error(
        `Nod cannot use "${path}" because a private-computer storage folder is not a normal directory. Rename or remove that entry, then try again.`,
      );
  }
}

async function bindSocket(path) {
  const server = createServer();
  const linked = `${path}l`;
  try {
    await new Promise((accept, reject) => {
      server.once('error', reject);
      server.listen(path, accept);
    });
    await link(path, linked);
  } finally {
    await new Promise((done) => server.close(done));
    await rm(path, { force: true }).catch(() => {});
    await rm(linked, { force: true }).catch(() => {});
  }
}

export async function assertComputerDirectoryAvailable(
  value,
  { dataRoot, platform = process.platform, realpathImpl = realpath } = {},
) {
  const fail = (reason) =>
    Object.assign(
      new Error(
        `Nod cannot reach its private-computer storage folder "${value}": ${reason} Reconnect the drive, then select Try again, or choose another folder in Settings.`,
      ),
      { code: 'NOD_COMPUTER_STORAGE_MISSING' },
    );
  let directory;
  try {
    if (!(await stat(value)).isDirectory()) throw new Error('It is not a folder.');
    directory = await realpathImpl(value);
  } catch (cause) {
    throw Object.assign(fail('It is missing or unreadable.'), { cause });
  }
  const normal = (path) => (platform === 'win32' ? path.toLowerCase() : path);
  if (normal(directory) !== normal(resolve(value))) throw fail('It was redirected elsewhere.');
  if (platform === 'win32' && networkShare(directory)) throw fail('It is now on a network share.');
  if (dataRoot && isWithin(await realpath(resolve(dataRoot)), directory))
    throw fail("It is inside Nod's own data.");
}

export async function validateComputerDirectory(
  value,
  {
    dataRoot,
    home = homedir(),
    platform = process.platform,
    flatpak = Boolean(process.env.FLATPAK_ID),
    currentDirectory,
    minimumFreeBytes = MINIMUM_COMPUTER_STORAGE_BYTES,
    statfsImpl = statfs,
    realpathImpl = realpath,
    socketImpl = bindSocket,
    maxPathLength,
  } = {},
) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096 || !isAbsolute(value))
    throw new Error('Choose an absolute folder path for the private computer.');
  const requested = resolve(value);
  const metadata = await stat(requested).catch((error) => {
    throw new Error(`Nod cannot use "${requested}": ${error.message}`);
  });
  if (!metadata.isDirectory())
    throw new Error(`Nod cannot use "${requested}": choose a folder, not a file.`);
  const directory = await realpathImpl(requested);
  if (platform === 'win32' && networkShare(directory))
    throw new Error(
      `Nod cannot use "${directory}": WSL cannot store the private computer on a network share. Choose a folder on a local drive.`,
    );
  if (dataRoot && isWithin(await realpath(resolve(dataRoot)), directory))
    throw new Error(`Nod cannot use "${directory}": choose a folder outside Nod's own data.`);
  if (
    dataRoot &&
    platform !== 'win32' &&
    isWithin(computerStoragePath(dataRoot, currentDirectory, { home }), directory)
  )
    throw new Error(
      `Nod cannot use "${directory}": choose a folder outside the current private computer.`,
    );
  if (
    platform === 'linux' &&
    flatpak &&
    ![home, '/media', '/run/media'].some((root) => isWithin(resolve(root), directory))
  )
    throw new Error(
      `Nod cannot access "${directory}" inside Flatpak. Choose a folder under your home directory, /media, or /run/media.`,
    );
  const longest = maxPathLength ?? (platform === 'darwin' ? 103 : 107) - LIMA_SOCKET_SUFFIX;
  if (platform !== 'win32' && Buffer.byteLength(directory) > longest)
    throw new Error(
      `Nod cannot use "${directory}": its path is too long for the private computer's sockets. Choose a folder whose path has at most ${longest} characters, or fewer if it uses accented or non-Latin letters.`,
    );

  const probe = join(directory, `.nod-storage-check-${randomUUID()}.tmp`);
  try {
    const file = await open(probe, 'wx', 0o600);
    try {
      await file.writeFile('Nod storage check');
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    throw new Error(`Nod cannot create files in "${directory}": ${error.message}`);
  } finally {
    await rm(probe, { force: true }).catch(() => {});
  }

  if (platform !== 'win32') {
    try {
      await socketImpl(join(directory, `.nod-s-${randomUUID().slice(0, 8)}`));
    } catch (error) {
      throw new Error(
        ['ENOTSUP', 'EOPNOTSUPP', 'EPERM'].includes(error.code)
          ? `Nod cannot use "${directory}": this drive's format does not support the sockets the private computer needs. Choose a folder on a macOS or Linux formatted drive, such as APFS, Mac OS Extended or ext4, not exFAT, FAT, NTFS or a network share.`
          : `Nod cannot create a socket in "${directory}": ${error.message}`,
      );
    }
  }

  if (minimumFreeBytes > 0) {
    let available;
    try {
      const space = await statfsImpl(directory);
      available = Number(space.bavail) * Number(space.bsize);
    } catch (error) {
      throw new Error(`Nod cannot check free space in "${directory}": ${error.message}`);
    }
    if (!Number.isFinite(available) || available < minimumFreeBytes) {
      const free = Number.isFinite(available) ? (available / 1024 ** 3).toFixed(1) : 'unknown';
      throw new Error(
        `Nod needs at least ${(minimumFreeBytes / 1024 ** 3).toFixed(0)} GB free in "${directory}". This folder has ${free} GB available.`,
      );
    }
  }
  return directory;
}
