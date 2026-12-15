import { randomUUID } from 'node:crypto';
import { posix, resolve } from 'node:path';
import type { Workspace } from '../../ports/computer.ts';
import { threadIdentity } from '../../ports/thread-identity.ts';
import { WorkspaceCommandError } from '../docker/command.ts';
import { workspaceFile } from '../docker/index.ts';
import type { DesktopJob, DesktopJobResult } from '../../shared/desktop-workspace.ts';
import type { DesktopWorkspaceQueue, QueuedDesktopJob } from '../../ports/desktop-workspace.ts';

interface PendingJob {
  id: string;
  job: DesktopJob;
  resolve(result: DesktopJobResult): void;
  reject(error: unknown): void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

interface JobWaiter {
  resolve(job: QueuedDesktopJob | undefined): void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

interface CancelWaiter {
  resolve(ids: string[]): void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

export type DesktopWorkspaceHandle = ReturnType<typeof createDesktopWorkspace>;

const defaultInstructions =
  'Commands run on the owner desktop computer, in a paired folder for this task. Use the tools already installed on that computer. There is no container and no display access is guaranteed. Keep outputs in this workspace.';
const writeChunkBytes = 256 * 1024;
const readChunkBytes = 128 * 1024;
const cancelGraceMs = 30_000;

export function createDesktopWorkspace(options: {
  workspaceRoot: string;
  instructions?: string;
  onlineMs?: number;
}) {
  const instructions = options.instructions ?? defaultInstructions;
  const onlineMs = options.onlineMs ?? 15_000;
  let disposed = false;
  let lastSeenAt = 0;
  const pendingJobs: PendingJob[] = [];
  const jobs = new Map<string, PendingJob>();
  const waiters = new Set<JobWaiter>();
  const cancels: string[] = [];
  const cancelWaiters = new Set<CancelWaiter>();

  function touch() {
    lastSeenAt = Date.now();
  }

  function settleWaiter(waiter: JobWaiter, job: QueuedDesktopJob | undefined) {
    if (!waiters.delete(waiter)) return;
    clearTimeout(waiter.timer);
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
    waiter.resolve(job);
  }

  function settleCancelWaiter(waiter: CancelWaiter, ids: string[]) {
    if (!cancelWaiters.delete(waiter)) return;
    clearTimeout(waiter.timer);
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
    waiter.resolve(ids);
  }

  function wakeWaiter() {
    const waiter = waiters.values().next().value as JobWaiter | undefined;
    if (!waiter || !pendingJobs.length) return;
    const entry = pendingJobs.shift()!;
    settleWaiter(waiter, { id: entry.id, job: entry.job });
  }

  function wakeCancelWaiters() {
    if (!cancels.length) return;
    for (const waiter of [...cancelWaiters]) settleCancelWaiter(waiter, cancels.splice(0));
  }

  function finish(entry: PendingJob, act: () => void) {
    if (!jobs.delete(entry.id)) return false;
    clearTimeout(entry.timer);
    if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
    const queued = pendingJobs.indexOf(entry);
    if (queued >= 0) pendingJobs.splice(queued, 1);
    act();
    return true;
  }

  function cancelJob(id: string, error: unknown) {
    const entry = jobs.get(id);
    if (!entry) return false;
    cancels.push(id);
    wakeCancelWaiters();
    return finish(entry, () => entry.reject(error));
  }

  function submit(
    job: DesktopJob,
    submitOptions: { signal?: AbortSignal; timeoutMs: number; timeoutMessage: string },
  ): Promise<DesktopJobResult> {
    if (disposed)
      return Promise.reject(new Error('The desktop workspace is unavailable. Restart Nod.'));
    const signal = submitOptions.signal;
    if (signal?.aborted) return Promise.reject(abortError(signal));
    return new Promise<DesktopJobResult>((resolveJob, rejectJob) => {
      const id = randomUUID();
      const entry: PendingJob = {
        id,
        job,
        resolve: resolveJob,
        reject: rejectJob,
        signal,
        timer: setTimeout(() => {
          cancelJob(
            id,
            new WorkspaceCommandError(
              true,
              `${submitOptions.timeoutMessage} Its result is unknown. The workspace is available.`,
            ),
          );
        }, submitOptions.timeoutMs),
      };
      entry.timer.unref?.();
      if (signal) {
        entry.onAbort = () => cancelJob(id, abortError(signal));
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      jobs.set(id, entry);
      pendingJobs.push(entry);
      wakeWaiter();
    });
  }

  const queue: DesktopWorkspaceQueue = {
    take(waitMs, signal) {
      touch();
      const entry = pendingJobs.shift();
      if (entry) return Promise.resolve({ id: entry.id, job: entry.job });
      if (disposed || waitMs <= 0 || signal?.aborted) return Promise.resolve(undefined);
      return new Promise<QueuedDesktopJob | undefined>((resolveJob) => {
        const waiter: JobWaiter = {
          resolve: resolveJob,
          signal,
          timer: setTimeout(() => settleWaiter(waiter, undefined), waitMs),
        };
        waiter.timer.unref?.();
        if (signal) {
          waiter.onAbort = () => settleWaiter(waiter, undefined);
          signal.addEventListener('abort', waiter.onAbort, { once: true });
        }
        waiters.add(waiter);
      });
    },
    takeCancels(waitMs, signal) {
      touch();
      if (cancels.length) return Promise.resolve(cancels.splice(0));
      if (disposed || waitMs <= 0 || signal?.aborted) return Promise.resolve([]);
      return new Promise<string[]>((resolveCancels) => {
        const waiter: CancelWaiter = {
          resolve: resolveCancels,
          signal,
          timer: setTimeout(() => settleCancelWaiter(waiter, []), waitMs),
        };
        waiter.timer.unref?.();
        if (signal) {
          waiter.onAbort = () => settleCancelWaiter(waiter, []);
          signal.addEventListener('abort', waiter.onAbort, { once: true });
        }
        cancelWaiters.add(waiter);
      });
    },
    complete(id, result) {
      const entry = jobs.get(id);
      if (!entry) return false;
      return finish(entry, () => entry.resolve(result));
    },
    online() {
      return !disposed && lastSeenAt > 0 && Date.now() - lastSeenAt <= onlineMs;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...jobs.values()]) finish(entry, () => entry.reject(abortError()));
      for (const waiter of [...waiters]) settleWaiter(waiter, undefined);
      for (const waiter of [...cancelWaiters]) settleCancelWaiter(waiter, []);
    },
  };

  const available = () => queue.online();

  const workspace: Workspace = {
    available,
    dispose: () => queue.dispose(),
    async writeArtifact(threadId, path, bytes, signal) {
      const id = threadIdentity(threadId);
      if (!bytes.byteLength) throw new Error('A file needs at least one byte.');
      const target = posix.relative(`/workspace/${id}`, workspaceFile(id, path));
      const temporary = `.nod-upload-${randomUUID()}`;
      try {
        for (let offset = 0; offset < bytes.byteLength; offset += writeChunkBytes) {
          const chunk = bytes.subarray(offset, offset + writeChunkBytes);
          const result = await submit(
            {
              kind: 'write',
              threadId: id,
              path: target,
              temporary,
              offset,
              data: Buffer.from(chunk).toString('base64'),
              done: offset + chunk.byteLength === bytes.byteLength,
            },
            {
              signal,
              timeoutMs: 60_000,
              timeoutMessage: 'The desktop workspace did not confirm a file write.',
            },
          );
          if (result.error) throw new Error(result.error);
        }
      } catch (error) {
        await submit(
          { kind: 'write-remove', threadId: id, temporary },
          { timeoutMs: 30_000, timeoutMessage: 'The desktop workspace did not confirm a cleanup.' },
        ).catch(() => {});
        throw error;
      }
    },
    async readArtifact(threadId, path, maxBytes) {
      const id = threadIdentity(threadId);
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
        throw new Error('The artifact size limit is invalid.');
      const full = workspaceFile(id, path);
      const target = posix.relative(`/workspace/${id}`, full);
      const chunks: Buffer[] = [];
      let size: number | undefined;
      let mtimeMs: number | undefined;
      let offset = 0;
      while (size === undefined || offset < size) {
        const result = await submit(
          {
            kind: 'read',
            threadId: id,
            path: target,
            offset,
            maxBytes,
            chunkBytes: readChunkBytes,
          },
          {
            timeoutMs: 60_000,
            timeoutMessage: 'The desktop workspace did not answer a file read.',
          },
        );
        if (result.error) {
          if (result.error === 'missing') throw new Error(`No file exists at ${full}.`);
          throw new Error(result.error);
        }
        if (result.size === undefined || result.mtimeMs === undefined || !result.data)
          throw new Error('The workspace file operation failed.');
        if (size === undefined) {
          size = result.size;
          mtimeMs = result.mtimeMs;
        } else if (result.size !== size || result.mtimeMs !== mtimeMs)
          throw new Error('The workspace file changed while it was read.');
        if (size > maxBytes) throw new Error('The workspace file operation failed: too large.');
        const data = Buffer.from(result.data, 'base64');
        chunks.push(data);
        offset += data.byteLength;
        if (!data.byteLength && offset < size)
          throw new Error('The workspace file operation failed.');
      }
      if (offset !== size) throw new Error('The workspace file operation failed.');
      return Buffer.concat(chunks, offset);
    },
    open(input) {
      const id = threadIdentity(input.threadId);
      if (resolve(input.workspacePath) !== resolve(options.workspaceRoot, id))
        throw new Error('The task workspace does not match its configured root.');
      const path = `/workspace/${id}`;
      return {
        path,
        instructions,
        available,
        async exec(script, { input: stdin, signal, timeoutMs = 600_000, onData } = {}) {
          if (input.bot)
            throw new Error('Bot sessions are not supported by the desktop workspace yet.');
          const combined = signal ? AbortSignal.any([signal, input.signal]) : input.signal;
          const timeout = Math.max(1000, timeoutMs);
          const result = await submit(
            {
              kind: 'exec',
              threadId: id,
              script,
              ...(stdin !== undefined ? { input: stdin } : {}),
              timeoutMs: timeout,
            },
            {
              signal: combined,
              timeoutMs: timeout + cancelGraceMs,
              timeoutMessage: 'The desktop workspace did not answer in time.',
            },
          );
          if (combined.aborted) throw abortError(combined);
          if (result.error) {
            if (result.stopped) throw new WorkspaceCommandError(true, result.error);
            throw new Error(result.error);
          }
          const stdout = result.stdout ? Buffer.from(result.stdout, 'base64') : Buffer.alloc(0);
          const stderr = result.stderr ? Buffer.from(result.stderr, 'base64') : Buffer.alloc(0);
          if (stdout.byteLength) onData?.(stdout);
          if (stderr.byteLength) onData?.(stderr);
          return { exitCode: result.exitCode ?? -1 };
        },
      };
    },
  };

  return { workspace, queue };
}

function abortError(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error('The desktop workspace command was aborted.');
  error.name = 'AbortError';
  return error;
}
