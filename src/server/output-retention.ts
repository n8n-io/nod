import { lstat, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export const defaultToolOutputRetentionDays = 7;

export function toolOutputRetentionMs(value = process.env.NOD_TOOL_OUTPUT_RETENTION_DAYS): number {
  if (value === undefined || value.trim() === '')
    return defaultToolOutputRetentionDays * 86_400_000;
  const days = Number(value.trim());
  if (!Number.isFinite(days) || days < 0)
    throw new Error('NOD_TOOL_OUTPUT_RETENTION_DAYS must be 0 or a positive number of days.');
  return days === 0 ? 0 : Math.floor(days * 86_400_000);
}

export async function pruneToolOutputs(
  workspaceRoot: string,
  maxAgeMs: number,
  now = Date.now(),
): Promise<number> {
  if (maxAgeMs <= 0) return 0;
  const threads = await readdir(workspaceRoot, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  let removed = 0;
  for (const thread of threads) {
    if (!thread.isDirectory()) continue;
    const directory = join(workspaceRoot, thread.name, '.nod', 'outputs');
    const info = await lstat(directory).catch(() => undefined);
    if (!info || !info.isDirectory()) continue;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      const file = join(directory, entry.name);
      const fileInfo = await lstat(file).catch(() => undefined);
      if (!fileInfo || !fileInfo.isFile()) continue;
      if (now - fileInfo.mtimeMs < maxAgeMs) continue;
      await unlink(file)
        .then(() => {
          removed += 1;
        })
        .catch(() => {});
    }
  }
  return removed;
}

export function startToolOutputRetention(
  workspaceRoot: string,
  maxAgeMs: number,
  intervalMs = 6 * 60 * 60 * 1000,
): () => void {
  if (maxAgeMs <= 0) return () => {};
  const run = () => {
    void pruneToolOutputs(workspaceRoot, maxAgeMs).catch(() => {});
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
