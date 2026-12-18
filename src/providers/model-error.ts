export function modelErrorText(value: string, secrets: string[] = []) {
  const values = [
    ...new Set(
      secrets.filter(Boolean).flatMap((value) => {
        const variants = [value, JSON.stringify(value).slice(1, -1)];
        try {
          variants.push(encodeURIComponent(value));
        } catch {}
        return variants;
      }),
    ),
  ].sort((left, right) => right.length - left.length);
  if (!values.length) return value;
  let result = '';
  for (let at = 0; at < value.length;) {
    const secret = values.find((secret) => value.startsWith(secret, at));
    result += secret ? '[redacted]' : value[at];
    at += secret?.length ?? 1;
  }
  return result;
}

const boundedErrorKeys = [
  'type',
  'code',
  'status',
  'param',
  'error_type',
  'provider_code',
] as const;

const boundedErrorValue = /^[a-zA-Z][a-zA-Z0-9_.\[\]-]{0,63}$/;

export function providerErrorFields(
  body: unknown,
  secrets: string[] = [],
): Record<string, string> | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const collected: Record<string, string> = {};
  const add = (key: (typeof boundedErrorKeys)[number], raw: unknown) => {
    if (collected[key] || typeof raw !== 'string') return;
    const value = raw.trim();
    if (!value || !boundedErrorValue.test(value)) return;
    if (key === 'type' && value.toLowerCase() === 'error') return;
    if (key === 'error_type' && value === collected.type) return;
    if (key === 'provider_code' && value === collected.code) return;
    if (modelErrorText(value, secrets) !== value) return;
    collected[key] = value;
  };
  const visit = (value: unknown, depth = 0) => {
    if (depth > 4 || !value || typeof value !== 'object' || Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    if (record.error && typeof record.error === 'object' && !Array.isArray(record.error))
      visit(record.error, depth + 1);
    for (const key of boundedErrorKeys) add(key, record[key]);
    if (record.metadata && typeof record.metadata === 'object' && !Array.isArray(record.metadata)) {
      const metadata = record.metadata as Record<string, unknown>;
      if (typeof metadata.raw === 'string') {
        try {
          visit(JSON.parse(metadata.raw), depth + 1);
        } catch {}
      }
      add('error_type', metadata.error_type);
      add('provider_code', metadata.provider_code);
    }
  };
  visit(body);
  return Object.keys(collected).length ? collected : undefined;
}

export function extractProviderErrorFields(text: string, secrets: string[] = []) {
  const start = text.indexOf('{');
  let end = start === -1 ? -1 : text.lastIndexOf('}');
  for (let tries = 0; end > start && tries < 50; tries++) {
    try {
      return providerErrorFields(JSON.parse(text.slice(start, end + 1)), secrets);
    } catch {
      end = text.lastIndexOf('}', end - 1);
    }
  }
  return undefined;
}

export class ModelServiceError extends Error {
  constructor(
    message: string,
    readonly reason?: string,
    readonly status?: number,
    readonly details?: string,
    readonly providerFields?: Record<string, string>,
  ) {
    super(message);
  }
}

export async function modelServiceError(
  response: Response,
  service: string,
  secrets: string[] = [],
  detailFields = ['message', 'type', 'code', 'status', 'param'],
) {
  let reason = response.statusText;
  let serviceReason: string | undefined;
  let errorFields: Record<string, string> | undefined;
  const isJson = /\/(?:json|[\w.-]+\+json)$/i.test(
    response.headers.get('content-type')?.split(';', 1)[0].trim() ?? '',
  );
  if (!isJson) {
    void response.body?.cancel().catch(() => {});
  } else {
    const reader = response.body?.getReader();
    let finished = false;
    try {
      if (reader) {
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            finished = true;
            break;
          }
          size += value.length;
          if (size > 16_384) break;
          chunks.push(value);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        errorFields = providerErrorFields(body, secrets);
        const error = body.error ?? body;
        if (typeof error === 'string') {
          if (error.trim()) reason = serviceReason = error;
        } else if (error && typeof error === 'object') {
          const message =
            typeof error.message === 'string' && error.message.trim()
              ? error.message
              : typeof error.detail === 'string' && error.detail.trim()
                ? error.detail
                : undefined;
          if (message) serviceReason = message;
          else if (
            detailFields.includes('description') &&
            typeof error.description === 'string' &&
            error.description.trim()
          )
            serviceReason = error.description;
          const fields = detailFields.flatMap((name) => {
            const value = name === 'message' && message ? message : error[name];
            return (typeof value === 'string' && value.trim()) || typeof value === 'number'
              ? [`${name}: ${typeof value === 'string' ? value.trim() : value}`]
              : [];
          });
          if (fields.length) {
            reason = fields.join('; ');
            serviceReason ??= reason;
          }
        }
      }
    } catch {
    } finally {
      if (finished) reader?.releaseLock();
      else void reader?.cancel().catch(() => {});
    }
  }
  const details = modelErrorText(reason, secrets).slice(0, 2000);
  const trimmedReason = serviceReason?.trim();
  return new ModelServiceError(
    `${service} failed (HTTP ${response.status})${reason ? `: ${details}` : '.'}`,
    trimmedReason ? modelErrorText(trimmedReason, secrets) : undefined,
    Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
      ? response.status
      : undefined,
    details,
    errorFields,
  );
}
