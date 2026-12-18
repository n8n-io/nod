import { lstat, readdir, realpath, unlink } from 'node:fs/promises';
import { join, sep } from 'node:path';

export const defaultToolOutputRetentionDays = 7;

export function toolOutputRetentionMs(value = process.env.NOD_TOOL_OUTPUT_RETENTION_DAYS): number {
  if (value === undefined || value.trim() === '')
    return defaultToolOutputRetentionDays * 86_400_000;
  const days = Number(value.trim());
  if (!Number.isFinite(days) || days < 0)
    throw new Error('NOD_TOOL_OUTPUT_RETENTION_DAYS must be 0 or a positive number of days.');
  return days === 0 ? 0 : Math.floor(days * 86_400_000);
}

async function resolveSafeDirectory(
  root: string,
  realRoot: string,
  segments: string[],
): Promise<string | undefined> {
  let current = root;
  for (const segment of segments) {
    current = join(current, segment);
    const info = await lstat(current).catch(() => undefined);
    if (!info || info.isSymbolicLink() || !info.isDirectory()) return undefined;
  }
  const real = await realpath(current).catch(() => undefined);
  if (!real || !real.startsWith(realRoot + sep)) return undefined;
  return real;
}

async function pruneOutputsDirectory(
  root: string,
  realRoot: string,
  baseSegments: string[],
  maxAgeMs: number,
  now: number,
): Promise<number> {
  const directory = await resolveSafeDirectory(root, realRoot, [
    ...baseSegments,
    '.nod',
    'outputs',
  ]);
  if (!directory) return 0;
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    const file = join(directory, entry.name);
    const fileInfo = await lstat(file).catch(() => undefined);
    if (!fileInfo || fileInfo.isSymbolicLink() || !fileInfo.isFile()) continue;
    if (now - fileInfo.mtimeMs < maxAgeMs) continue;
    await unlink(file)
      .then(() => {
        removed += 1;
      })
      .catch(() => {});
  }
  return removed;
}

async function listSubdirectories(
  root: string,
  realRoot: string,
  segments: string[],
): Promise<string[]> {
  const directory = await resolveSafeDirectory(root, realRoot, segments);
  if (!directory) return [];
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name);
}

export async function pruneToolOutputs(
  workspaceRoot: string,
  maxAgeMs: number,
  now = Date.now(),
): Promise<number> {
  if (maxAgeMs <= 0) return 0;
  const realRoot = await realpath(workspaceRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!realRoot) return 0;
  const threads = await readdir(realRoot, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  let removed = 0;
  for (const thread of threads) {
    if (!thread.isDirectory() || thread.isSymbolicLink()) continue;
    removed += await pruneOutputsDirectory(realRoot, realRoot, [thread.name], maxAgeMs, now);
    for (const group of ['tasks', 'bots'] as const) {
      const children = await listSubdirectories(realRoot, realRoot, [thread.name, group]);
      for (const child of children) {
        removed += await pruneOutputsDirectory(
          realRoot,
          realRoot,
          [thread.name, group, child],
          maxAgeMs,
          now,
        );
        if (group === 'bots') {
          const botTasks = await listSubdirectories(realRoot, realRoot, [
            thread.name,
            'bots',
            child,
            'tasks',
          ]);
          for (const task of botTasks)
            removed += await pruneOutputsDirectory(
              realRoot,
              realRoot,
              [thread.name, 'bots', child, 'tasks', task],
              maxAgeMs,
              now,
            );
        }
      }
    }
  }
  return removed;
}

export function startToolOutputRetention(
  prune: (maxAgeMs: number) => Promise<number>,
  maxAgeMs: number,
  intervalMs = 6 * 60 * 60 * 1000,
): () => void {
  if (maxAgeMs <= 0) return () => {};
  const run = () => {
    void prune(maxAgeMs).catch(() => {});
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
