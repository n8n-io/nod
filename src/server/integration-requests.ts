import { abortable } from '../shared/abortable.ts';
import type {
  IntegrationSearch,
  IntegrationSession,
  IntegrationProvider,
} from '../ports/integrations.ts';

export type AppWork = 'read' | 'background' | 'action';
export type AppDispatch = AppWork | 'approved';
export type RequestActivity =
  | { event: 'app_dispatch'; active: number; queuedMs: number; work: AppDispatch }
  | { event: 'app_cooldown'; remainingMs: number; status: 429 | 503 }
  | { event: 'app_session'; result: 'new' | 'reused' }
  | { event: 'app_search'; result: 'cached' | 'joined' | 'remote' | 'definitions' };

export function integrationRequests(
  stop: AbortSignal,
  check: (work: AppDispatch) => void,
  record?: (data: RequestActivity) => void,
) {
  const waiting = new Set<{ work: AppDispatch; start: () => void }>();
  let active = 0;
  let background = false;

  function advance() {
    if (active >= 2) return;
    const next =
      [...waiting].find((item) => item.work !== 'background') ??
      (!background && waiting.values().next().value);
    if (!next) return;
    waiting.delete(next);
    active++;
    if (next.work === 'background') background = true;
    next.start();
  }

  async function run<T>(
    work: AppDispatch,
    signal: AbortSignal | undefined,
    operation: () => Promise<T>,
  ) {
    const cancellation = AbortSignal.any(signal ? [stop, signal] : [stop]);
    cancellation.throwIfAborted();
    check(work);
    const queued = Date.now();
    await new Promise<void>((resolve, reject) => {
      const item = {
        work,
        start: () => {
          cancellation.removeEventListener('abort', cancel);
          resolve();
        },
      };
      function cancel() {
        waiting.delete(item);
        reject(cancellation.reason);
      }
      cancellation.addEventListener('abort', cancel, { once: true });
      waiting.add(item);
      advance();
    });
    try {
      cancellation.throwIfAborted();
      check(work);
      record?.({
        event: 'app_dispatch',
        work,
        active,
        queuedMs: Math.max(0, Math.min(600_000, Date.now() - queued)),
      });
      return await operation();
    } finally {
      active--;
      if (work === 'background') background = false;
      advance();
    }
  }

  const cached = new Map<string, { value: IntegrationSearch; until: number }>();
  const pending = new Map<
    string,
    { controller: AbortController; users: number; result: Promise<IntegrationSearch> }
  >();
  async function search(
    key: string,
    signal: AbortSignal | undefined,
    fetch: (signal: AbortSignal) => Promise<IntegrationSearch>,
  ) {
    signal?.throwIfAborted();
    stop.throwIfAborted();
    const hit = cached.get(key);
    if (hit && hit.until > Date.now()) {
      record?.({ event: 'app_search', result: 'cached' });
      return structuredClone(hit.value);
    }
    cached.delete(key);
    let request = pending.get(key);
    record?.({ event: 'app_search', result: request ? 'joined' : 'remote' });
    if (!request) {
      const controller = new AbortController();
      const shared = AbortSignal.any([stop, controller.signal]);
      const result = fetch(shared)
        .then((value) => {
          shared.throwIfAborted();
          if (value.tools && Object.keys(value.tools).length) {
            if (cached.size >= 32) cached.delete(cached.keys().next().value!);
            cached.set(key, { value, until: Date.now() + 60_000 });
          }
          return value;
        })
        .finally(() => {
          if (pending.get(key)?.controller === controller) pending.delete(key);
        });
      request = { controller, result, users: 0 };
      pending.set(key, request);
    }
    request.users++;
    try {
      return structuredClone(await abortable(request.result, signal));
    } finally {
      request.users--;
      if (request.users === 0 && pending.get(key) === request) {
        pending.delete(key);
        request.controller.abort();
      }
    }
  }
  return { run, search, invalidate: () => cached.clear() };
}

export function turnSessions(
  provider: IntegrationProvider,
  stop: AbortSignal,
  record?: (data: RequestActivity) => void,
) {
  const turns = new Map<string, Map<string, IntegrationSession>>();
  const expiry = new Map<string, ReturnType<typeof setTimeout>>();
  function discard(session: IntegrationSession) {
    provider.deleteSession(session.id).catch(() => {});
  }
  function endTurn(id: string) {
    clearTimeout(expiry.get(id));
    expiry.delete(id);
    const sessions = turns.get(id);
    turns.delete(id);
    sessions?.forEach(discard);
  }
  function clear() {
    for (const id of turns.keys()) endTurn(id);
  }
  stop.addEventListener('abort', clear, { once: true });
  async function use<T>(
    turnId: string | undefined,
    scope: string,
    open: () => Promise<IntegrationSession>,
    operation: (session: IntegrationSession) => Promise<T>,
  ) {
    stop.throwIfAborted();
    const sessions = turnId
      ? (turns.get(turnId) ?? new Map<string, IntegrationSession>())
      : undefined;
    if (turnId && sessions) {
      turns.set(turnId, sessions);
      clearTimeout(expiry.get(turnId));
      expiry.set(turnId, setTimeout(() => endTurn(turnId), 5 * 60_000).unref());
    }
    const idle = sessions?.get(scope);
    sessions?.delete(scope);
    record?.({ event: 'app_session', result: idle ? 'reused' : 'new' });
    const session = idle ?? (await open());
    let keep = false;
    try {
      stop.throwIfAborted();
      const result = await operation(session);
      if (
        turnId &&
        sessions &&
        turns.get(turnId) === sessions &&
        sessions.size < 16 &&
        !sessions.has(scope)
      ) {
        sessions.set(scope, session);
        keep = true;
      }
      return result;
    } finally {
      if (!keep) discard(session);
    }
  }
  return { use, endTurn, clear };
}
