import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const localKeyPattern = /^[A-Za-z0-9_-]{43}$/;

export async function localKey(
  dataRoot: string,
  name: 'access-key' | 'trace-key' | '.prompt-cache-key',
) {
  const path = join(dataRoot, name);
  if (!localKeyPattern.test(await readFile(path, 'utf8').catch(() => ''))) {
    await mkdir(dataRoot, { recursive: true, mode: 0o700 });
    const draft = `${path}.${randomUUID()}`;
    await writeFile(draft, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
    await link(draft, path)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      })
      .finally(() => rm(draft, { force: true }));
  }
  const info = await lstat(path);
  const key = info.isFile() ? await readFile(path, 'utf8') : '';
  if (!localKeyPattern.test(key)) throw new Error(`Delete ${path} and restart Nod.`);
  if (info.mode & 0o077) await chmod(path, 0o600);
  return key;
}
