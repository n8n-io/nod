import { AsyncLocalStorage } from 'node:async_hooks';

export type FailureLogSink = (
  event: string,
  error: unknown,
  context?: Record<string, unknown>,
) => void;

const failures = new AsyncLocalStorage<FailureLogSink>();

export function withFailureLog<T>(sink: FailureLogSink, run: () => T): T {
  return failures.run(sink, run);
}

function field(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).slice(0, 64)
    : undefined;
}

function httpStatus(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined;
}

const consoleReasons: Record<string, ReadonlySet<string>> = {
  channel_message_dropped: new Set([
    'unsupported_chat',
    'not_owner',
    'from_me',
    'own_echo',
    'other_nod',
    'missing_id',
    'lid_lookup_failed',
    'decrypt_failed',
    'unsupported_type',
    'resend_ignored',
    'queue_full',
  ]),
  channel_inbound_dropped: new Set([
    'invalid_message',
    'not_linked',
    'other_nod',
    'unsupported_message',
    'unknown_sender',
    'unsupported_type',
  ]),
  channel_connection_failed: new Set([
    'signed_out',
    'replaced',
    'forbidden',
    'device_version',
    'version_refused',
    'session_rejected',
    'disconnected',
  ]),
};

const consoleAddressing = new Set(['lid', 'phone', 'other']);

function boundedCount(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000
    ? value
    : undefined;
}

function consoleReport(event: string, error: unknown, context?: Record<string, unknown>) {
  const { name, code, statusCode, status } = (error ?? {}) as Record<string, unknown>;
  const report: Record<string, unknown> = {
    event,
    name: field(name),
    code: field(code),
    statusCode: field(statusCode),
    status: httpStatus(status),
  };
  const reason = context?.reason;
  if (typeof reason === 'string' && consoleReasons[event]?.has(reason)) report.reason = reason;
  const addressing = context?.addressing;
  if (typeof addressing === 'string' && consoleAddressing.has(addressing))
    report.addressing = addressing;
  const suppressed = boundedCount(context?.suppressed);
  if (suppressed !== undefined) report.suppressed = suppressed;
  return report;
}

export function logFailure(event: string, error: unknown, context?: Record<string, unknown>) {
  try {
    void Promise.resolve(failures.getStore()?.(event, error, context)).catch(() => {});
  } catch {}
  console.error(JSON.stringify(consoleReport(event, error, context)));
}

const repeats = new Map<string, { at: number; count: number }>();

export function logRepeatedFailure(
  event: string,
  key: string,
  error: unknown,
  context?: Record<string, unknown>,
) {
  const id = `${event}:${key}`.slice(0, 300);
  const seen = repeats.get(id);
  if (seen && Date.now() - seen.at < 600_000) {
    seen.count += 1;
    return;
  }
  repeats.delete(id);
  repeats.set(id, { at: Date.now(), count: 0 });
  if (repeats.size > 200) repeats.delete(repeats.keys().next().value!);
  logFailure(event, error, { ...context, count: (seen?.count ?? 0) + 1 });
}
