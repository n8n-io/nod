import assert from 'node:assert/strict';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import {
  assertComputerDirectoryAvailable,
  assertComputerStoragePathSafe,
  computerStoragePath,
  validateComputerDirectory,
} from '../runtime/computer-storage.mjs';
import { removeComputer } from '../runtime/index.mjs';

const GB = 1024 ** 3;
const space = (gb) => async () => ({ bavail: gb, bsize: GB });
const socketOk = async () => {};

async function sandbox(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nod-storage-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataRoot = join(root, 'profile');
  const folder = join(root, 'chosen');
  await mkdir(dataRoot);
  await mkdir(folder);
  return { root, dataRoot, folder };
}

test('the default private-computer location is unchanged and custom folders keep each profile apart', () => {
  const home = resolve('/synthetic-home');
  const drive = resolve('/Volumes/Fast Drive');
  const a = computerStoragePath('/profiles/a', undefined, { home });
  assert.equal(dirname(a), join(home, '.nod-desktop'));
  assert.match(basename(a), /^[a-f0-9]{12}$/);
  const customA = computerStoragePath('/profiles/a', drive, { home });
  const customB = computerStoragePath('/profiles/b', drive, { home });
  assert.equal(customA, join(drive, '.nod-desktop', basename(a)));
  assert.notEqual(customA, customB);
});

test('a writable folder with enough room is accepted and leaves no probe file behind', async (t) => {
  const { dataRoot, folder } = await sandbox(t);
  const result = await validateComputerDirectory(folder, {
    dataRoot,
    statfsImpl: space(60),
    socketImpl: socketOk,
    maxPathLength: 1000,
  });
  assert.equal(result.toLowerCase(), folder.toLowerCase());
});

test('missing, file, relative, profile-internal and too-small folders are rejected', async (t) => {
  const { root, dataRoot, folder } = await sandbox(t);
  const file = join(root, 'file.txt');
  await writeFile(file, 'x');
  const options = {
    dataRoot,
    platform: 'linux',
    statfsImpl: space(60),
    socketImpl: socketOk,
    maxPathLength: 1000,
  };
  await assert.rejects(validateComputerDirectory(join(root, 'missing'), options), /cannot use/);
  await assert.rejects(validateComputerDirectory(file, options), /not a file/);
  await assert.rejects(validateComputerDirectory('relative', options), /absolute/);
  await assert.rejects(validateComputerDirectory(dataRoot, options), /outside Nod/);
  await assert.rejects(
    validateComputerDirectory(folder, { ...options, statfsImpl: space(19) }),
    /at least 20 GB free/,
  );
  await assert.rejects(
    validateComputerDirectory(folder, { ...options, platform: 'win32', statfsImpl: space(19) }),
    /at least 20 GB free/,
  );
});

test('Windows refuses a folder that resolves to a network share', async (t) => {
  const { dataRoot, folder } = await sandbox(t);
  await assert.rejects(
    validateComputerDirectory(folder, {
      dataRoot,
      platform: 'win32',
      realpathImpl: async () => '\\\\192.168.0.2\\Share',
    }),
    /network share/,
  );
});

test('Mac and Linux refuse a drive or share that cannot hold the private computer sockets', async (t) => {
  const { dataRoot, folder } = await sandbox(t);
  for (const platform of ['darwin', 'linux']) {
    for (const code of ['ENOTSUP', 'EPERM']) {
      await assert.rejects(
        validateComputerDirectory(folder, {
          dataRoot,
          platform,
          statfsImpl: space(60),
          maxPathLength: 1000,
          socketImpl: async () => {
            throw Object.assign(new Error('operation not permitted'), { code });
          },
        }),
        /format does not support the sockets.*exFAT, FAT, NTFS or a network share/,
      );
    }
  }
});

test(
  'the real socket probe also hard-links the socket, as Lima does',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { dataRoot, folder } = await sandbox(t);
    const fs = await import('node:fs/promises');
    const link = t.mock.method(fs.default, 'link', async () => {
      throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    });
    syncBuiltinESMExports();
    t.after(() => {
      link.mock.restore();
      syncBuiltinESMExports();
    });
    await assert.rejects(
      validateComputerDirectory(folder, { dataRoot, statfsImpl: space(60), maxPathLength: 1000 }),
      /format does not support the sockets/,
    );
    assert.deepEqual(
      (await fs.readdir(folder)).filter((name) => name.startsWith('.nod-')),
      [],
    );
  },
);

test('Mac and Linux refuse a folder path too long for Lima sockets', async (t) => {
  const { dataRoot, folder } = await sandbox(t);
  const options = { dataRoot, statfsImpl: space(60), socketImpl: socketOk };
  for (const [platform, longest] of [
    ['linux', 51],
    ['darwin', 47],
  ])
    await assert.rejects(
      validateComputerDirectory(folder, {
        ...options,
        platform,
        realpathImpl: async () => `/${'a'.repeat(longest)}`,
      }),
      new RegExp(`path is too long.*at most ${longest} characters`),
    );
  const accented = `/${'é'.repeat(30)}`;
  assert.ok(accented.length <= 51 && Buffer.byteLength(accented) > 51);
  await assert.rejects(
    validateComputerDirectory(folder, {
      ...options,
      platform: 'linux',
      realpathImpl: async () => accented,
    }),
    /path is too long.*accented or non-Latin letters/,
  );
  assert.ok(
    await validateComputerDirectory(folder, {
      ...options,
      platform: 'linux',
      maxPathLength: Buffer.byteLength(folder),
    }),
  );
});

test('a new folder inside the current private computer is refused', async (t) => {
  const { root, dataRoot } = await sandbox(t);
  const current = join(root, 'current');
  const inside = computerStoragePath(dataRoot, current);
  await mkdir(inside, { recursive: true });
  await assert.rejects(
    validateComputerDirectory(inside, {
      dataRoot,
      currentDirectory: current,
      platform: 'darwin',
      statfsImpl: space(60),
      socketImpl: socketOk,
      maxPathLength: 1000,
    }),
    /outside the current private computer/,
  );
});

test('Flatpak accepts only its already granted storage roots', async (t) => {
  const { root, dataRoot, folder } = await sandbox(t);
  const options = {
    dataRoot,
    platform: 'linux',
    flatpak: true,
    statfsImpl: space(60),
    socketImpl: socketOk,
    maxPathLength: 1000,
  };
  await assert.rejects(
    validateComputerDirectory(folder, { ...options, home: join(root, 'home') }),
    /Flatpak/,
  );
  assert.ok(await validateComputerDirectory(folder, { ...options, home: root }));
});

test('a saved folder is only usable while it is still the same reachable local folder', async (t) => {
  const { root, dataRoot, folder } = await sandbox(t);
  await assertComputerDirectoryAvailable(folder, { dataRoot });
  await assert.rejects(assertComputerDirectoryAvailable(join(root, 'unplugged'), { dataRoot }), {
    code: 'NOD_COMPUTER_STORAGE_MISSING',
    message: /Reconnect the drive/,
  });
  await assert.rejects(
    assertComputerDirectoryAvailable(folder, {
      dataRoot,
      platform: 'win32',
      realpathImpl: async () => '\\\\192.168.0.2\\Share',
    }),
    { code: 'NOD_COMPUTER_STORAGE_MISSING' },
  );
  await assert.rejects(assertComputerDirectoryAvailable(dataRoot, { dataRoot }), /Nod's own data/);
  const target = join(root, 'elsewhere');
  const link = join(root, 'linked');
  await mkdir(target);
  await symlink(target, link, 'junction');
  await assert.rejects(assertComputerDirectoryAvailable(link, { dataRoot }), /redirected/);
});

test(
  'a symlinked private-computer namespace is refused before Lima can follow it',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, dataRoot, folder } = await sandbox(t);
    const outside = join(root, 'outside');
    await mkdir(outside);
    await assertComputerStoragePathSafe(dataRoot, folder);
    await symlink(outside, join(folder, '.nod-desktop'));
    await assert.rejects(assertComputerStoragePathSafe(dataRoot, folder), /not a normal directory/);
  },
);

test(
  'removing a custom private computer deletes only that profile and keeps app settings',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, dataRoot: profile, folder } = await sandbox(t);
    const own = computerStoragePath(profile, folder);
    const other = computerStoragePath(join(root, 'other-profile'), folder);
    const commandLog = join(root, 'limactl.log');
    const lima = join(root, 'runtime-assets/lima/bin/limactl');
    await mkdir(join(own, 'nod'), { recursive: true });
    await mkdir(other, { recursive: true });
    await mkdir(join(root, 'runtime-assets/lima/bin'), { recursive: true });
    await mkdir(join(profile, 'desktop-runtime'), { recursive: true });
    await writeFile(join(root, 'runtime-assets/manifest.json'), '{}');
    await writeFile(join(own, 'nod/lima.yaml'), 'synthetic Lima config');
    await writeFile(
      lima,
      `#!/bin/sh\ntest -d "$LIMA_HOME" || exit 23\nprintf '%s\\n' "$*" >> '${commandLog}'\n`,
    );
    await chmod(lima, 0o700);
    await writeFile(join(profile, 'desktop-runtime/state.json'), JSON.stringify({ limaHome: own }));
    await writeFile(join(profile, 'settings.json'), JSON.stringify({ computerDirectory: folder }));
    await writeFile(join(other, 'synthetic-disk'), 'other profile');

    await removeComputer({ dataRoot: profile, resourcesPath: root, computerDirectory: folder });

    assert.equal(await readFile(commandLog, 'utf8'), 'delete --force nod\n');
    await assert.rejects(readFile(join(own, 'nod/lima.yaml')));
    await assert.rejects(readFile(join(profile, 'desktop-runtime/state.json')));
    assert.equal(
      await readFile(join(profile, 'settings.json'), 'utf8'),
      JSON.stringify({ computerDirectory: folder }),
    );
    assert.equal(await readFile(join(other, 'synthetic-disk'), 'utf8'), 'other profile');
  },
);
