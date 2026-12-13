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

const consoleContextFields = ['reason', 'addressing', 'suppressed'] as const;

function boundedValue(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number')
    return Number.isInteger(value) && value >= 0 && value <= 10_000 ? value : undefined;
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(value) ? value : undefined;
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
  for (const key of consoleContextFields) {
    const value = boundedValue(context?.[key]);
    if (value !== undefined) report[key] = value;
  }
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
