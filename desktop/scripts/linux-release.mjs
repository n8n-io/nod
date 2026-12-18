import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const bundleName = 'nod-linux-x64.flatpak';
const tarballName = 'nod-linux-x64.tar.gz';
const manifestName = 'release-linux-x64.json';
const checksumsName = 'SHA256SUMS-linux-x64';
const sizeLimit = 1900 * 1024 ** 2;
const digestPattern = /^[a-f0-9]{64}$/;

async function digest(path) {
  const value = createHash('sha256');
  for await (const chunk of createReadStream(path)) value.update(chunk);
  return value.digest('hex');
}

function checkReleaseFile(entry) {
  if (entry.bytes <= 0 || entry.bytes > sizeLimit)
    throw new Error(`The Linux ${entry.file} must fit in one release file of at most 1900 MiB.`);
}

export async function packageLinuxBundle({ root, bundle, app, version, source, commit }) {
  const bytes = (await stat(bundle)).size;
  checkReleaseFile({ file: bundleName, bytes });
  const directory = join(root, 'dist/desktop/linux-x64');
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  await copyFile(bundle, join(directory, bundleName));
  const manifest = {
    platform: 'linux-x64',
    version,
    source,
    commit,
    bundle: { file: bundleName, bytes, sha256: await digest(bundle) },
  };
  if (app) {
    const { create } = await import('tar');
    const path = join(directory, tarballName);
    await create(
      { cwd: dirname(app), file: path, gzip: { level: 6 }, portable: true, noMtime: true },
      [basename(app)],
    );
    manifest.tarball = {
      file: tarballName,
      bytes: (await stat(path)).size,
      sha256: await digest(path),
    };
    checkReleaseFile(manifest.tarball);
  }
  await writeFile(join(directory, manifestName), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(
    join(directory, checksumsName),
    [manifest.bundle, ...(manifest.tarball ? [manifest.tarball] : [])]
      .map((entry) => `${entry.sha256}  ${entry.file}\n`)
      .join(''),
  );
  await linuxReleaseFiles(root, { version, source });
}

export async function linuxReleaseFiles(root, { version, source }) {
  const directory = join(root, 'dist/desktop/linux-x64');
  const manifest = JSON.parse(await readFile(join(directory, manifestName), 'utf8'));
  if (
    !/^\d+\.\d+\.\d+$/.test(version || '') ||
    !/^[a-f0-9]{40}$/.test(source || '') ||
    manifest.platform !== 'linux-x64' ||
    manifest.version !== version ||
    manifest.source !== source ||
    !digestPattern.test(manifest.commit || '') ||
    manifest.bundle?.file !== bundleName ||
    !digestPattern.test(manifest.bundle.sha256 || '') ||
    !Number.isSafeInteger(manifest.bundle.bytes) ||
    manifest.bundle.bytes <= 0 ||
    (manifest.tarball &&
      (manifest.tarball.file !== tarballName ||
        !digestPattern.test(manifest.tarball.sha256 || '') ||
        !Number.isSafeInteger(manifest.tarball.bytes) ||
        manifest.tarball.bytes <= 0))
  )
    throw new Error('The Linux release does not match its source or Flatpak commit.');
  const entries = [manifest.bundle, ...(manifest.tarball ? [manifest.tarball] : [])];
  for (const entry of entries) checkReleaseFile(entry);
  for (const entry of entries) {
    const path = join(directory, entry.file);
    if ((await stat(path)).size !== entry.bytes || (await digest(path)) !== entry.sha256)
      throw new Error(`The Linux release file failed its checksum: ${entry.file}`);
  }
  if (
    (await readFile(join(directory, checksumsName), 'utf8')) !==
    entries.map((entry) => `${entry.sha256}  ${entry.file}\n`).join('')
  )
    throw new Error('The Linux checksums do not match.');
  return [manifestName, checksumsName, ...entries.map((entry) => entry.file)].map((file) =>
    join(directory, file),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await packageLinuxBundle({
    root: process.cwd(),
    bundle: resolve('.local', bundleName),
    app: resolve('dist/desktop', 'Nod-linux-x64'),
    version: process.env.NOD_DESKTOP_VERSION,
    source: process.env.NOD_RELEASE_SOURCE,
    commit: process.env.NOD_FLATPAK_COMMIT,
  });
}
