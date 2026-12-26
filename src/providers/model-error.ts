import { modelErrorField, modelErrorFields } from '../ports/models.ts';
import { modelFailureReason } from '../shared/model-quota.ts';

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

export function providerIssue(reason?: string) {
  if (!reason) return undefined;
  if (/\bdoes not support ["']?choice\b/i.test(reason)) return 'unsupported_choice';
  if (/\bunsupported decision parameter for ["'`]?choices\b/i.test(reason))
    return 'unsupported_choices_parameter';
  if (/\baccount policy blocked this model\b/i.test(reason)) return 'policy_blocked';
  if (/\bclear_thinking_20251015\b/i.test(reason)) return 'clear_thinking_20251015';
  if (/\bclear_thinking(?:_\d{8})?\b/i.test(reason)) return 'clear_thinking';
  return undefined;
}

function providerErrorFields(
  body: unknown,
  secrets: string[] = [],
): Record<string, string> | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const collected: Record<string, string> = {};
  const add = (key: (typeof modelErrorFields)[number], raw: unknown) => {
    const value = modelErrorField(key, raw);
    if (!value || collected[key]) return;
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
    for (const key of modelErrorFields) add(key, record[key]);
    if (record.metadata && typeof record.metadata === 'object' && !Array.isArray(record.metadata)) {
      const metadata = record.metadata as Record<string, unknown>;
      if (typeof metadata.raw === 'string') {
        try {
          visit(JSON.parse(metadata.raw), depth + 1);
        } catch {}
      } else visit(metadata.raw, depth + 1);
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
  get providerIssue() {
    return providerIssue(this.reason);
  }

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
  const reader = response.body?.getReader();
  const deadline = setTimeout(() => void reader?.cancel().catch(() => {}), 1000);
  try {
    if (
      reader &&
      /\/(?:json|[\w.-]+\+json)$/i.test(
        response.headers.get('content-type')?.split(';', 1)[0].trim() ?? '',
      )
    ) {
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 16_384) break;
        chunks.push(value);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      errorFields = providerErrorFields(body, secrets);
      const error = body.error ?? body;
      if (typeof error === 'string' && error.trim()) reason = serviceReason = error;
      else if (error && typeof error === 'object') {
        const message = [
          error.message,
          error.detail,
          ...(detailFields.includes('description') ? [error.description] : []),
        ].find((value) => typeof value === 'string' && value.trim());
        const raw = error.metadata?.raw;
        const upstream =
          raw && (typeof raw === 'string' || typeof raw === 'object')
            ? modelFailureReason(typeof raw === 'string' ? raw : JSON.stringify(raw))
            : undefined;
        if (upstream && /[\p{L}\p{N}]/u.test(upstream)) serviceReason = upstream;
        else if (message) serviceReason = message;
        const fields = detailFields.flatMap((name) => {
          const value = name === 'message' && message ? message : error[name];
          return (typeof value === 'string' && value.trim()) || typeof value === 'number'
            ? [`${name}: ${value}`]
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
    clearTimeout(deadline);
    void reader?.cancel().catch(() => {});
    reader?.releaseLock();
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
