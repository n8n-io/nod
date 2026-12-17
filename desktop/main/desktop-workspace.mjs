import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const outputLimitBytes = 4 * 1024 * 1024;
const helperPath = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const identityPattern = /^[A-Za-z0-9_-]+$/;
const temporaryPattern = /^\.nod-upload-[A-Za-z0-9-]+$/;

function boundedError(error, fallback) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return message && message.length <= 500 ? message : fallback;
}

function resultError(error, fallback = 'The desktop workspace command failed.') {
  return { error: boundedError(error, fallback) };
}

export function createDesktopWorkspaceAgent({
  request,
  root,
  retryMs = 1000,
  pollSeconds = 25,
  onError,
}) {
  if (typeof request !== 'function') throw new Error('A request function is required.');
  if (typeof root !== 'string' || !isAbsolute(root))
    throw new Error('The desktop workspace folder is invalid.');
  const controller = new AbortController();
  const active = new Map();
  let stopped = false;
  let failures = 0;

  function fail(error) {
    if (stopped) return;
    try {
      onError?.(error instanceof Error ? error : new Error(String(error)));
    } catch {}
  }

  async function backoff() {
    failures = Math.min(failures + 1, 5);
    await delay(Math.min(retryMs * 2 ** (failures - 1), 30_000), undefined, {
      signal: controller.signal,
    }).catch(() => {});
  }

  function threadDir(threadId) {
    if (typeof threadId !== 'string' || !identityPattern.test(threadId)) return undefined;
    return join(root, threadId);
  }

  function contained(dir, relative) {
    if (
      typeof relative !== 'string' ||
      !relative ||
      relative.includes('\0') ||
      relative.includes('\\') ||
      isAbsolute(relative)
    )
      return undefined;
    const target = resolve(dir, relative);
    const base = resolve(dir);
    return target === base || target.startsWith(base + sep) ? target : undefined;
  }

  async function withinReal(dir, target) {
    const [realDir, realTarget] = await Promise.all([realpath(dir), realpath(target)]);
    return realTarget === realDir || realTarget.startsWith(realDir + sep);
  }

  function shellCommand(script) {
    if (process.platform === 'win32')
      return [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', script]];
    return [existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', ['-c', script]];
  }

  function environment() {
    if (process.platform === 'win32')
      return {
        ComSpec: process.env.ComSpec,
        PATH: process.env.PATH ?? '',
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        USERPROFILE: process.env.USERPROFILE,
      };
    return {
      PATH: `${helperPath}:${process.env.PATH ?? ''}`,
      HOME: homedir(),
      LANG: process.env.LANG,
      LC_ALL: process.env.LC_ALL,
      TMPDIR: process.env.TMPDIR,
    };
  }

  function killTree(child) {
    if (!child.pid) return;
    if (process.platform === 'win32') {
      child.kill('SIGKILL');
      return;
    }
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }

  function runExec(dir, job, signal) {
    return new Promise((resolveRun) => {
      const script = String(job.script ?? '')
        .split(`/workspace/${job.threadId}`)
        .join(dir);
      const [command, args] = shellCommand(script);
      let child;
      try {
        child = spawn(command, args, {
          cwd: dir,
          env: environment(),
          detached: process.platform !== 'win32',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (error) {
        resolveRun(resultError(error, 'The desktop command could not start.'));
        return;
      }
      const stdout = [];
      const stderr = [];
      let total = 0;
      let overLimit = false;
      let timedOut = false;
      let cancelled = false;
      let settled = false;
      const timer = setTimeout(
        () => {
          timedOut = true;
          killTree(child);
        },
        Math.max(1, Number(job.timeoutMs) || 0),
      );
      timer.unref?.();
      function onAbort() {
        cancelled = true;
        killTree(child);
      }
      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
      function collect(chunks, chunk) {
        total += chunk.length;
        if (total > outputLimitBytes) {
          if (!overLimit) {
            overLimit = true;
            killTree(child);
          }
          return;
        }
        chunks.push(chunk);
      }
      child.stdout.on('data', (chunk) => collect(stdout, chunk));
      child.stderr.on('data', (chunk) => collect(stderr, chunk));
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolveRun(resultError(error, 'The desktop command could not start.'));
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        const out = Buffer.concat(stdout);
        const err = Buffer.concat(stderr);
        if (cancelled)
          return resolveRun({
            exitCode: -1,
            stdout: out.toString('base64'),
            stderr: err.toString('base64'),
            error: 'The desktop command was cancelled.',
            stopped: true,
          });
        if (timedOut)
          return resolveRun({
            exitCode: -1,
            stdout: out.toString('base64'),
            stderr: err.toString('base64'),
            error: 'The desktop command timed out.',
            stopped: true,
          });
        if (overLimit)
          return resolveRun({
            exitCode: -1,
            stdout: out.toString('base64'),
            stderr: err.toString('base64'),
            error: 'The desktop command output exceeded the size limit.',
            stopped: true,
          });
        resolveRun({
          exitCode: code ?? -1,
          stdout: out.toString('base64'),
          stderr: err.toString('base64'),
        });
      });
      if (typeof job.input === 'string') child.stdin.end(job.input);
      else child.stdin.end();
    });
  }

  async function executeRead(dir, job) {
    const target = contained(dir, job.path);
    if (!target) return { error: 'invalid_path' };
    let info;
    try {
      info = await lstat(target);
    } catch (error) {
      return { error: error?.code === 'ENOENT' ? 'missing' : 'failed' };
    }
    if (info.isSymbolicLink()) return { error: 'symlink' };
    if (!info.isFile()) return { error: 'not_file' };
    if (!(await withinReal(dir, target).catch(() => false))) return { error: 'symlink' };
    const maxBytes = Number(job.maxBytes);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) return { error: 'invalid_path' };
    if (info.size > maxBytes) return { error: 'too_large' };
    const offset = Number(job.offset) || 0;
    const chunkBytes = Math.max(1, Number(job.chunkBytes) || 131072);
    const length = Math.max(0, Math.min(chunkBytes, info.size - offset));
    const handle = await open(target, 'r');
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return {
        data: buffer.subarray(0, bytesRead).toString('base64'),
        size: info.size,
        mtimeMs: info.mtimeMs,
      };
    } finally {
      await handle.close();
    }
  }

  async function executeWrite(dir, job) {
    if (typeof job.temporary !== 'string' || !temporaryPattern.test(job.temporary))
      return { error: 'invalid_path' };
    const temporary = join(dir, job.temporary);
    await mkdir(dirname(temporary), { recursive: true });
    const offset = Number(job.offset) || 0;
    const data = Buffer.from(String(job.data ?? ''), 'base64');
    let handle;
    try {
      if (offset === 0) {
        handle = await open(temporary, 'w');
      } else {
        handle = await open(temporary, 'r+');
        const info = await handle.stat();
        if (info.size !== offset) {
          await handle.close();
          return { error: 'The desktop workspace file changed while it was written.' };
        }
      }
      await handle.write(data, 0, data.length, offset);
      await handle.close();
      handle = undefined;
    } catch (error) {
      await handle?.close().catch(() => {});
      return resultError(error, 'The desktop workspace file operation failed.');
    }
    if (!job.done) return {};
    const target = contained(dir, job.path);
    if (!target) {
      await rm(temporary, { force: true }).catch(() => {});
      return { error: 'invalid_path' };
    }
    await mkdir(dirname(target), { recursive: true });
    const existing = await lstat(target).catch((error) => {
      if (error?.code === 'ENOENT') return undefined;
      throw error;
    });
    if (existing?.isDirectory()) {
      await rm(temporary, { force: true }).catch(() => {});
      return { error: 'is_directory' };
    }
    if (existing?.isSymbolicLink()) {
      await rm(temporary, { force: true }).catch(() => {});
      return { error: 'symlink' };
    }
    try {
      if (process.platform === 'win32' && existing) await rm(target, { force: true });
      await rename(temporary, target);
      return {};
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {});
      return resultError(error, 'The desktop workspace file operation failed.');
    }
  }

  async function execute(job) {
    const dir = threadDir(job?.threadId);
    if (!dir || typeof job?.kind !== 'string') return { error: 'invalid job' };
    await mkdir(dir, { recursive: true });
    if (job.kind === 'exec') {
      const jobController = new AbortController();
      active.set(job.id, jobController);
      try {
        const result = await runExec(
          dir,
          job,
          AbortSignal.any([jobController.signal, controller.signal]),
        );
        return jobController.signal.aborted ? { ...result, skipResult: true } : result;
      } finally {
        active.delete(job.id);
      }
    }
    if (job.kind === 'read') return executeRead(dir, job);
    if (job.kind === 'write') return executeWrite(dir, job);
    if (job.kind === 'write-remove') {
      if (typeof job.temporary === 'string' && temporaryPattern.test(job.temporary))
        await rm(join(dir, job.temporary), { force: true }).catch(() => {});
      return {};
    }
    return { error: 'invalid job' };
  }

  async function postResult(id, result) {
    const response = await request(`/api/desktop-workspace/jobs/${id}/result`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(result),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new Error(`Desktop workspace result refused (status ${response.status}).`);
  }

  async function pollJobs() {
    while (!stopped) {
      try {
        const response = await request(`/api/desktop-workspace/jobs?wait=${pollSeconds}`, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout((pollSeconds + 10) * 1000),
          ]),
          redirect: 'error',
        });
        if (response.status === 204) {
          failures = 0;
          continue;
        }
        if (!response.ok)
          throw new Error(`Desktop workspace unavailable (status ${response.status}).`);
        failures = 0;
        const payload = await response.json();
        const id = typeof payload?.id === 'string' ? payload.id : undefined;
        const job = payload?.job && typeof payload.job === 'object' ? payload.job : undefined;
        if (!id || !job) continue;
        const result = await execute({ ...job, id }).catch((error) =>
          resultError(error, 'The desktop workspace command failed.'),
        );
        if (stopped) break;
        const { skipResult, ...posted } = result;
        if (!skipResult) await postResult(id, posted).catch((error) => fail(error));
      } catch (error) {
        if (stopped || controller.signal.aborted) break;
        fail(error);
        await backoff();
      }
    }
  }

  async function pollCancels() {
    while (!stopped) {
      try {
        const response = await request(`/api/desktop-workspace/cancels?wait=${pollSeconds}`, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout((pollSeconds + 10) * 1000),
          ]),
          redirect: 'error',
        });
        if (!response.ok)
          throw new Error(`Desktop workspace cancels unavailable (status ${response.status}).`);
        const body = await response.json();
        if (Array.isArray(body?.ids)) for (const id of body.ids) active.get(id)?.abort();
      } catch {
        if (stopped || controller.signal.aborted) break;
        await delay(Math.min(retryMs, 5000), undefined, { signal: controller.signal }).catch(
          () => {},
        );
      }
    }
  }

  void mkdir(root, { recursive: true }).catch((error) => fail(error));
  const jobsLoop = pollJobs();
  const cancelsLoop = pollCancels();
  return async function stop() {
    if (stopped) return;
    stopped = true;
    controller.abort();
    for (const jobController of active.values()) jobController.abort();
    await Promise.allSettled([jobsLoop, cancelsLoop]);
  };
}
