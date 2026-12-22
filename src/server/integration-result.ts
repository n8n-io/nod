import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';

const appResultInlineChars = 40_000;

const emailContentFields = new Set([
  'subject',
  'preview',
  'snippet',
  'messagetext',
  'body',
  'bodytext',
  'bodyhtml',
  'html',
  'text',
  'content',
  'payload',
  'parts',
  'data',
  'headers',
]);
const emailMetadataFields = new Set([
  'id',
  'messageid',
  'threadid',
  'sender',
  'from',
  'to',
  'recipient',
  'recipients',
  'date',
  'timestamp',
  'messagetimestamp',
  'receivedat',
  'internaldate',
  'labelids',
]);
const emailMetadataHeaders = new Set(['from', 'to', 'delivered-to', 'date', 'message-id']);
const fieldName = (name: string) => name.replaceAll('_', '').toLowerCase();

function emailText(value: unknown, field = ''): string {
  if (typeof value === 'string')
    return field === 'data' && /^[A-Za-z0-9+/_=-]+$/.test(value)
      ? Buffer.from(value, 'base64url').toString('utf8')
      : value;
  if (Array.isArray(value)) return value.map((entry) => emailText(entry, field)).join('\n');
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  if (typeof record.name === 'string' && typeof record.value === 'string')
    return record.name.toLowerCase() === 'subject' ? record.value : '';
  return Object.entries(record)
    .filter(([key]) => emailContentFields.has(fieldName(key)))
    .map(([key, entry]) => emailText(entry, fieldName(key)))
    .join('\n');
}

export type Mail = { from: string; subject: string; text: string };

export type MailCheck = (
  emails: Mail[],
  signal?: AbortSignal,
) => Promise<Array<boolean | string | undefined>>;

const mailCheckChars = 8000;
const mailCheckOverlap = 400;
const maxMailCheckChunks = 8;

function extractMailText(text: string) {
  const parts: string[] = [];
  const nodes: DefaultTreeAdapterTypes.Node[] = [parseFragment(text, { scriptingEnabled: false })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.nodeName === 'style' || node.nodeName === 'script') continue;
    if ('value' in node) parts.push(node.value);
    if ('attrs' in node)
      for (const attribute of node.attrs)
        if (attribute.name === 'href') parts.push(attribute.value);
    const children =
      'content' in node ? node.content.childNodes : 'childNodes' in node ? node.childNodes : [];
    for (let index = children.length - 1; index >= 0; index--) nodes.push(children[index]!);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function mailCheckText(text: string) {
  const clean = extractMailText(text);
  if (clean.length <= mailCheckChars) return clean;
  const tail = mailCheckChars / 4;
  return `${clean.slice(0, mailCheckChars - tail)} … ${clean.slice(-tail)}`;
}

export function mailCheckChunks(text: string): string[] | undefined {
  const clean = extractMailText(text);
  if (clean.length <= mailCheckChars) return [clean];
  const step = mailCheckChars - mailCheckOverlap;
  const chunks: string[] = [];
  for (let start = 0; start < clean.length; start += step) {
    chunks.push(clean.slice(start, start + mailCheckChars));
    if (start + mailCheckChars >= clean.length) break;
    if (chunks.length >= maxMailCheckChunks) return undefined;
  }
  return chunks;
}

export function isEmailFile(file: { name: string; mimeType: string }) {
  const mime = file.mimeType.toLowerCase().split(';', 1)[0]?.trim() ?? '';
  return mime === 'message/rfc822' || /\.eml$/i.test(file.name.trim());
}

function decodeCharset(bytes: Uint8Array, charset = 'utf-8'): string | undefined {
  const normalized =
    charset
      .trim()
      .replace(/^["']|["']$/g, '')
      .toLowerCase() || 'utf-8';
  const label =
    normalized === 'us-ascii' || normalized === 'ascii'
      ? 'utf-8'
      : normalized === 'utf8'
        ? 'utf-8'
        : normalized === 'latin1'
          ? 'iso-8859-1'
          : normalized;
  try {
    return new TextDecoder(label, { fatal: false }).decode(bytes);
  } catch {
    return undefined;
  }
}

function decodeQuotedPrintable(input: string, headerMode = false): Uint8Array | undefined {
  const unfolded = headerMode ? input.replaceAll('_', ' ') : input.replace(/=(?:\r\n|\n|\r)/g, '');
  const bytes: number[] = [];
  for (let index = 0; index < unfolded.length; index++) {
    const ch = unfolded[index]!;
    if (ch === '=') {
      const hex = unfolded.slice(index + 1, index + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        index += 2;
        continue;
      }
      if (headerMode) return undefined;
    }
    bytes.push(unfolded.charCodeAt(index) & 0xff);
  }
  return Uint8Array.from(bytes);
}

function decodeBase64Bytes(input: string): Uint8Array | undefined {
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array();
  if (cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) return undefined;
  return Buffer.from(cleaned, 'base64');
}

function decodeRfc2047(value: string): string | undefined {
  const collapsed = value.replace(/\?=[ \t]+=\?/g, '?==?');
  const pattern = /=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi;
  let result = '';
  let last = 0;
  for (const match of collapsed.matchAll(pattern)) {
    result += collapsed.slice(last, match.index);
    const charset = match[1]!;
    const encoding = match[2]!.toUpperCase();
    const payload = match[3]!;
    const bytes =
      encoding === 'B' ? decodeBase64Bytes(payload) : decodeQuotedPrintable(payload, true);
    if (!bytes) return undefined;
    const decoded = decodeCharset(bytes, charset);
    if (decoded === undefined) return undefined;
    result += decoded;
    last = (match.index ?? 0) + match[0].length;
  }
  result += collapsed.slice(last);
  return result;
}

function parseMimeHeaders(head: string) {
  const headers: Record<string, string> = {};
  let current = '';
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && current) {
      headers[current] = `${headers[current]} ${line.trim()}`.trim();
      continue;
    }
    const colon = line.indexOf(':');
    if (colon > 0) {
      current = line.slice(0, colon).trim().toLowerCase();
      headers[current] = line.slice(colon + 1).trim();
    } else current = '';
  }
  return headers;
}

function parseHeaderParams(header: string | undefined) {
  if (!header) return { value: '', params: {} as Record<string, string> };
  const [first, ...rest] = header.split(';');
  const params: Record<string, string> = {};
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
      val = val.slice(1, -1);
    params[key] = val;
  }
  return { value: (first ?? '').trim().toLowerCase(), params };
}

function decodeTransferEncoding(
  body: string,
  encoding: string | undefined,
): Uint8Array | undefined {
  const enc = (encoding ?? '7bit').trim().toLowerCase() || '7bit';
  if (enc === '7bit' || enc === '8bit' || enc === 'binary') return Buffer.from(body, 'latin1');
  if (enc === 'base64') return decodeBase64Bytes(body);
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body, false);
  return undefined;
}

function splitMultipart(body: string, boundary: string): string[] | undefined {
  const delimiter = `--${boundary}`;
  const lines = body.split(/\r?\n/);
  const parts: string[] = [];
  let current: string[] | undefined;
  for (const line of lines) {
    let end = line.length;
    while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
    const trimmed = end === line.length ? line : line.slice(0, end);
    if (trimmed === `${delimiter}--`) {
      if (current) parts.push(current.join('\r\n'));
      return parts.length ? parts : undefined;
    }
    if (trimmed === delimiter) {
      if (current) parts.push(current.join('\r\n'));
      current = [];
      continue;
    }
    if (current) current.push(line);
  }
  if (current) parts.push(current.join('\r\n'));
  return parts.length ? parts : undefined;
}

function parseMimeMessage(
  raw: string,
  depth = 0,
): { from: string; subject: string; text: string } | { error: string } {
  if (depth > 10) return { error: 'the email structure is too deeply nested to check' };
  const leadingBreak = raw.match(/^\r?\n/);
  const split = leadingBreak ? null : raw.match(/\r?\n\r?\n/);
  let head = leadingBreak || !split ? '' : raw.slice(0, split.index);
  let body = leadingBreak
    ? raw.slice(leadingBreak[0].length)
    : split
      ? raw.slice((split.index ?? 0) + split[0].length)
      : raw;
  let headers = parseMimeHeaders(head);
  if (head && !Object.keys(headers).length) {
    head = '';
    body = raw;
    headers = {};
  }
  const from = decodeRfc2047(headers.from ?? '');
  const subject = decodeRfc2047(headers.subject ?? '');
  if (from === undefined || subject === undefined)
    return { error: 'the email headers could not be decoded' };
  const contentType = parseHeaderParams(headers['content-type']);
  const mediaType = contentType.value || 'text/plain';
  const disposition = parseHeaderParams(headers['content-disposition']);
  const filename = disposition.params.filename ?? contentType.params.name ?? '';
  if (mediaType.startsWith('multipart/')) {
    const boundary = contentType.params.boundary;
    if (!boundary) return { error: 'the email multipart boundary is missing' };
    const parts = splitMultipart(body, boundary);
    if (!parts) return { error: 'the email multipart body could not be parsed' };
    const texts: string[] = [];
    for (const part of parts) {
      const parsed = parseMimeMessage(part, depth + 1);
      if ('error' in parsed) return parsed;
      if (parsed.subject) texts.push(parsed.subject);
      if (parsed.text) texts.push(parsed.text);
    }
    return { from, subject, text: texts.join('\n') };
  }
  if (
    mediaType === 'message/rfc822' ||
    mediaType === 'message/global' ||
    /\.eml$/i.test(filename.trim())
  ) {
    const bytes = decodeTransferEncoding(body, headers['content-transfer-encoding']);
    if (!bytes) return { error: 'the nested email encoding could not be decoded' };
    const nested = parseMimeMessage(Buffer.from(bytes).toString('latin1'), depth + 1);
    if ('error' in nested) return nested;
    return {
      from,
      subject,
      text: [nested.from, nested.subject, nested.text].filter(Boolean).join('\n'),
    };
  }
  if (mediaType.startsWith('text/')) {
    const bytes = decodeTransferEncoding(body, headers['content-transfer-encoding']);
    if (!bytes) return { error: 'the email transfer encoding could not be decoded' };
    const text = decodeCharset(bytes, contentType.params.charset);
    if (text === undefined) return { error: 'the email character set could not be decoded' };
    return { from, subject, text };
  }
  if (
    /^(?:image|audio|video|font)\//.test(mediaType) ||
    mediaType === 'application/pkcs7-signature' ||
    mediaType === 'application/pgp-signature'
  )
    return { from, subject, text: '' };
  return { error: `unsupported email part (${mediaType})` };
}

export async function screenEmailFile(
  file: { name: string; mimeType: string; bytes: Uint8Array },
  check: MailCheck,
  signal?: AbortSignal,
): Promise<{ withheld: false } | { withheld: true; message: string; reason?: string }> {
  const raw = Buffer.from(file.bytes).toString('latin1');
  const parsed = parseMimeMessage(raw);
  if ('error' in parsed) return { withheld: true, message: uncheckedHidden, reason: parsed.error };
  const from = parsed.from.slice(0, 300);
  const subject = (parsed.subject || file.name).slice(0, 300);
  const chunks = mailCheckChunks(parsed.text);
  if (!chunks)
    return { withheld: true, message: uncheckedHidden, reason: 'the email is too long to check' };
  const results = await check(
    chunks.map((text) => ({ from, subject, text })),
    signal,
  ).catch((error: unknown) =>
    chunks.map(() => (error instanceof Error ? error.message : String(error))),
  );
  if (results.some((entry) => entry === true))
    return { withheld: true, message: verificationHidden };
  const badIndex = results.findIndex((entry) => entry !== false);
  if (badIndex !== -1 || results.length !== chunks.length)
    return {
      withheld: true,
      message: uncheckedHidden,
      reason: String(
        (badIndex !== -1 ? results[badIndex] : undefined) ?? 'the check gave no answer',
      ).slice(0, 300),
    };
  return { withheld: false };
}

export const noMailCheck: MailCheck = async () => {
  throw new Error('Mail checks are unavailable.');
};

function headerValue(headers: Array<{ name: string; value: string }>, name: string) {
  return headers.find((entry) => entry.name.toLowerCase() === name)?.value ?? '';
}

function fieldValue(record: Record<string, unknown>, names: string[]) {
  const entry = Object.entries(record).find(([key]) => names.includes(fieldName(key)))?.[1];
  return typeof entry === 'string' ? entry : entry === undefined ? '' : JSON.stringify(entry);
}

const verificationHidden =
  'Verification email content is private. For a sign-in code, hand the page to the owner with browser handoff so they enter it there.';
const uncheckedHidden =
  'Nod could not check whether this email is for signing in, so its content is private.';

export function hiddenEmail(value: unknown) {
  const message = (value as { message?: unknown } | null)?.message;
  return (
    typeof value === 'object' && (message === verificationHidden || message === uncheckedHidden)
  );
}

export async function privateEmailResult(
  value: unknown,
  check: MailCheck,
  signal?: AbortSignal,
): Promise<unknown> {
  const emails: Mail[] = [];
  type Checks = Awaited<ReturnType<MailCheck>>;
  const withheld = new Map<string, number>();
  type Render = (checks: Checks) => unknown;
  function prepare(value: unknown): Render {
    if (typeof value === 'string' && /^[\s]*[\[{]/.test(value)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        return () => value;
      }
      const render = prepare(parsed);
      return (checks) => JSON.stringify(render(checks));
    }
    if (Array.isArray(value)) {
      const children = value.map((entry) => prepare(entry));
      return (checks) => children.map((render) => render(checks));
    }
    if (!value || typeof value !== 'object') return () => value;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return () => value;
    const record = value as Record<string, unknown>;
    const payload = record.payload as Record<string, unknown> | undefined;
    const headers = [record.headers, payload?.headers].flatMap((entries) =>
      Array.isArray(entries)
        ? entries.filter(
            (entry): entry is { name: string; value: string } =>
              entry && typeof entry.name === 'string' && typeof entry.value === 'string',
          )
        : [],
    );
    const isMail =
      Object.entries(record).some(
        ([key, entry]) =>
          ['sender', 'from', 'to', 'recipient', 'recipients'].includes(fieldName(key)) &&
          /[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/.test(
            typeof entry === 'string' ? entry : (JSON.stringify(entry) ?? ''),
          ),
      ) ||
      headers.some(
        (entry) =>
          ['from', 'to'].includes(entry.name.toLowerCase()) &&
          /[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/.test(entry.value),
      );
    let slot: { start: number; count: number } | { tooLong: true } | undefined;
    if (isMail) {
      const from = (fieldValue(record, ['sender', 'from']) || headerValue(headers, 'from')).slice(
        0,
        300,
      );
      const subject = (fieldValue(record, ['subject']) || headerValue(headers, 'subject')).slice(
        0,
        300,
      );
      const chunks = mailCheckChunks(emailText(record));
      if (!chunks) slot = { tooLong: true };
      else {
        slot = { start: emails.length, count: chunks.length };
        for (const text of chunks) emails.push({ from, subject, text });
      }
    }
    const children = Object.entries(record).map(([key, entry]) => [key, prepare(entry)] as const);
    return (checks) => {
      if (slot !== undefined) {
        const expectedCount = 'tooLong' in slot ? 1 : slot.count;
        const chunkResults =
          'tooLong' in slot
            ? ['the email is too long to check']
            : checks.slice(slot.start, slot.start + slot.count);
        const access = chunkResults.some((entry) => entry === true);
        const badIndex = access ? -1 : chunkResults.findIndex((entry) => entry !== false);
        if (access || badIndex !== -1 || chunkResults.length !== expectedCount) {
          const safe = Object.fromEntries(
            Object.entries(record).filter(
              ([key, entry]) =>
                emailMetadataFields.has(fieldName(key)) &&
                (typeof entry === 'string' ||
                  typeof entry === 'number' ||
                  (Array.isArray(entry) && entry.every((item) => typeof item === 'string'))),
            ),
          );
          const metadata = headers
            .filter((entry) => emailMetadataHeaders.has(entry.name.toLowerCase()))
            .map(({ name, value }) => ({ name, value }));
          if (!access) {
            const rawReason = badIndex !== -1 ? chunkResults[badIndex] : undefined;
            const reason = String(rawReason ?? 'the check gave no answer').slice(0, 300);
            withheld.set(reason, (withheld.get(reason) ?? 0) + 1);
          }
          return {
            ...safe,
            ...(metadata.length && { headers: metadata }),
            message: access ? verificationHidden : uncheckedHidden,
          };
        }
      }
      return Object.fromEntries(children.map(([key, render]) => [key, render(checks)]));
    };
  }
  const render = prepare(value);
  const checks = emails.length
    ? await check(emails, signal).catch((error: unknown) =>
        emails.map(() => (error instanceof Error ? error.message : String(error))),
      )
    : [];
  const result = render(checks);
  if (!withheld.size) return result;
  const count = [...withheld.values()].reduce((sum, value) => sum + value, 0);
  const contentWithheld = {
    emails: count,
    message: `The read succeeded, but Nod withheld the subject and content of ${count} ${count === 1 ? 'email' : 'emails'} because it could not check whether they are for signing in: ${[
      ...withheld,
    ]
      .map(([reason, emails]) => `${reason} (${emails})`)
      .join('; ')}. Their content is unknown, not empty. Tell the owner what was withheld and why.`,
  };
  return result && typeof result === 'object' && !Array.isArray(result)
    ? Object.assign({ contentWithheld }, result, { contentWithheld })
    : { contentWithheld, result };
}

export async function inlineAppResult(
  result: unknown,
  save: (text: string) => Promise<string>,
  check: MailCheck,
  signal?: AbortSignal,
  nested = false,
) {
  result = await privateEmailResult(result, check, signal);
  if (nested) return result;
  const text = JSON.stringify(result ?? null);
  if (text.length <= appResultInlineChars) return result;
  const bytes = Buffer.byteLength(text);
  const preview = text.slice(0, 2000);
  try {
    return {
      workspaceFile: await save(text),
      bytes,
      preview,
      message:
        'The full app result is saved in this workspace file. Inspect it with read or bash, for example jq, instead of repeating the request.',
    };
  } catch (error) {
    return {
      bytes,
      preview,
      message: `The full app result could not be saved to the workspace (${error instanceof Error ? error.message : String(error)}). Only this preview is available. Do not repeat a completed write to recover it.`,
    };
  }
}
