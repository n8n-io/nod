const LEDGER_OPEN = '<action-ledger>';
const secretTokenPattern =
  /https?:\/\/[^\s/@]+:[^\s/@]+@|\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;
const digitRunPattern = /\d+(?:[\s-]+\d+)*/g;

function luhnValid(digits: string) {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

function holdsCardNumber(text: string) {
  for (const [run] of text.matchAll(digitRunPattern)) {
    const groups = run.split(/[\s-]+/);
    for (let start = 0; start < groups.length; start++) {
      let digits = '';
      for (let end = start; end < groups.length; end++) {
        digits += groups[end];
        if (digits.length > 19) break;
        if (luhnValid(digits)) return true;
      }
    }
  }
  return false;
}

function containsSensitiveSecret(text: string) {
  const flat = text.replace(/[^\S\n]*\n\s*/g, '');
  return (
    secretTokenPattern.test(text) ||
    secretTokenPattern.test(flat) ||
    holdsCardNumber(text) ||
    holdsCardNumber(flat)
  );
}
const LEDGER_CLOSE = '</action-ledger>';
const MAX_LEDGER_CHARS = 4_000;
const MAX_PROSE_TAIL_CHARS = 16_000;

const internalPathPattern =
  /(?:\/(?:Users|home|var|private|tmp|etc|opt|Library)\/[^\s"'<>]+|[A-Za-z]:\\[^\s"'<>]+)/g;
const secretAssignmentPattern =
  /\b(?:NOD_OWNER_KEY|API_KEY|SECRET|TOKEN|PASSWORD|AUTHORIZATION)\s*[:=]\s*\S+/gi;
const codeIdPattern =
  /\b(?:(?:INV|PO|RFC|INC|ORD|CLA|CASE|REF|TICKET|PR|ISSUE|DOC|EVT|MSG|REQ|TXN|ACCT|CONF|BOOK)-[A-Z0-9-]{2,20}|[A-Z]{2,5}-\d{2,8}|#\d{3,8})\b/g;
const amountPattern =
  /(?:[$€£]\s?\d[\d,]*(?:\.\d{1,2})?|\b(?:USD|EUR|GBP)\s?\d[\d,]*(?:\.\d{1,2})?\b)/g;
const datePattern =
  /\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?)\b/gi;
const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const decisionPattern =
  /\b(?:never|do\s+not|don't|custody|confidential|private|restricted|not\s+allowed|approved|confirm|confirmed|decline|declined|cancel|cancelled|canceled|instead|moved\s+to|reschedule|deadline|prefer|only\s+send|do\s+not\s+share)\b/i;
const targetArgKeys = [
  'action',
  'tool',
  'to',
  'recipient',
  'recipients',
  'email',
  'channel',
  'threadId',
  'messageId',
  'eventId',
  'calendarId',
  'page_id',
  'pageId',
  'fileId',
  'spreadsheetId',
  'issueId',
  'subject',
  'title',
  'date',
  'start',
  'amount',
  'query',
  'path',
];

export interface LedgerMessage {
  role: string;
  content: unknown;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
}

interface ParsedLedger {
  actions: string[];
  ids: string[];
  amounts: string[];
  dates: string[];
  recipients: string[];
  decisions: string[];
}

function scrub(value: string): string {
  const cleaned = value
    .replace(secretAssignmentPattern, '[redacted]')
    .replace(internalPathPattern, '[path]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || containsSensitiveSecret(cleaned)) return '';
  return cleaned;
}

function addUnique(list: string[], value: string, max: number) {
  const clean = scrub(value);
  if (!clean) return;
  if (list.includes(clean)) return;
  if (list.length >= max) list.shift();
  list.push(clean);
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (
        part &&
        typeof part === 'object' &&
        'type' in part &&
        (part as { type?: unknown }).type === 'text'
      ) {
        return String((part as { text?: unknown }).text ?? '');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function toolCallsFromContent(
  content: unknown,
): Array<{ id?: string; name: string; args: Record<string, unknown> }> {
  if (!Array.isArray(content)) return [];
  const calls: Array<{ id?: string; name: string; args: Record<string, unknown> }> = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as { type?: unknown; id?: unknown; name?: unknown; arguments?: unknown };
    if (item.type !== 'toolCall' || typeof item.name !== 'string') continue;
    const args =
      item.arguments && typeof item.arguments === 'object' && !Array.isArray(item.arguments)
        ? (item.arguments as Record<string, unknown>)
        : {};
    calls.push({
      id: typeof item.id === 'string' ? item.id : undefined,
      name: item.name,
      args,
    });
  }
  return calls;
}

function summarizeArgs(args: Record<string, unknown>): string {
  const nested =
    args.args && typeof args.args === 'object' && !Array.isArray(args.args)
      ? (args.args as Record<string, unknown>)
      : args.input && typeof args.input === 'object' && !Array.isArray(args.input)
        ? (args.input as Record<string, unknown>)
        : undefined;
  const flat: Record<string, unknown> = { ...args, ...(nested ?? {}) };
  const parts: string[] = [];
  for (const key of targetArgKeys) {
    const raw = flat[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const text = Array.isArray(raw) ? raw.slice(0, 3).join(',') : String(raw);
    const clean = scrub(text).slice(0, 60);
    if (clean) parts.push(`${key}=${clean}`);
    if (parts.length >= 4) break;
  }
  return parts.join(' ');
}

function parsePriorLedger(previousSummary?: string): ParsedLedger {
  const ledger: ParsedLedger = {
    actions: [],
    ids: [],
    amounts: [],
    dates: [],
    recipients: [],
    decisions: [],
  };
  if (!previousSummary) return ledger;
  const start = previousSummary.indexOf(LEDGER_OPEN);
  const end = previousSummary.indexOf(LEDGER_CLOSE);
  if (start < 0 || end <= start) return ledger;
  const block = previousSummary.slice(start + LEDGER_OPEN.length, end);
  for (const rawLine of block.split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('- action: ')) addUnique(ledger.actions, line.slice(10), 24);
    else if (line.startsWith('- decision: ')) addUnique(ledger.decisions, line.slice(12), 16);
    else if (line.startsWith('ids: ')) {
      for (const item of line.slice(5).split(', ')) addUnique(ledger.ids, item, 30);
    } else if (line.startsWith('amounts: ')) {
      for (const item of line.slice(9).split(', ')) addUnique(ledger.amounts, item, 20);
    } else if (line.startsWith('dates: ')) {
      for (const item of line.slice(7).split(', ')) addUnique(ledger.dates, item, 20);
    } else if (line.startsWith('recipients: ')) {
      for (const item of line.slice(12).split(', ')) addUnique(ledger.recipients, item, 20);
    }
  }
  return ledger;
}

export function stripActionLedger(summary?: string): string {
  if (!summary) return '';
  const start = summary.indexOf(LEDGER_OPEN);
  const end = summary.indexOf(LEDGER_CLOSE);
  if (start < 0 || end <= start) return summary.trim();
  return `${summary.slice(0, start)}\n${summary.slice(end + LEDGER_CLOSE.length)}`.trim();
}

export function boundPreviousSummary(previousSummary?: string): string | undefined {
  if (!previousSummary) return previousSummary;
  const prose = stripActionLedger(previousSummary);
  if (prose.length <= MAX_PROSE_TAIL_CHARS) return previousSummary;
  const tail = prose.slice(-MAX_PROSE_TAIL_CHARS);
  const start = previousSummary.indexOf(LEDGER_OPEN);
  const end = previousSummary.indexOf(LEDGER_CLOSE);
  const ledger =
    start >= 0 && end > start
      ? `\n\n${previousSummary.slice(start, end + LEDGER_CLOSE.length)}`
      : '';
  return `[Earlier summary prose truncated to continuity tail]\n${tail}${ledger}`;
}

export function buildActionLedger(
  previousSummary: string | undefined,
  messages: LedgerMessage[],
): string {
  const ledger = parsePriorLedger(previousSummary);
  const resultStatus = new Map<string, string>();
  for (const msg of messages) {
    if (msg.role === 'toolResult' && msg.toolCallId) {
      const text = textFromContent(msg.content);
      const status = msg.isError
        ? /refused|denied|declined|not permitted/i.test(text)
          ? 'refused'
          : /uncertain|interrupted/i.test(text)
            ? 'uncertain'
            : 'error'
        : 'ok';
      resultStatus.set(msg.toolCallId, status);
    }
  }

  for (const msg of messages) {
    const text = textFromContent(msg.content);
    if (msg.role === 'assistant') {
      for (const call of toolCallsFromContent(msg.content)) {
        const status = call.id ? (resultStatus.get(call.id) ?? 'unknown') : 'called';
        const argSummary = summarizeArgs(call.args);
        addUnique(
          ledger.actions,
          `${call.name}${argSummary ? `(${argSummary})` : ''} -> ${status}`,
          24,
        );
        const argJson = JSON.stringify(call.args);
        for (const m of argJson.matchAll(emailPattern)) addUnique(ledger.recipients, m[0], 20);
        for (const m of argJson.matchAll(codeIdPattern)) addUnique(ledger.ids, m[0], 30);
        for (const m of argJson.matchAll(amountPattern)) addUnique(ledger.amounts, m[0], 20);
        for (const m of argJson.matchAll(datePattern)) addUnique(ledger.dates, m[0], 20);
      }
    }
    if (msg.role === 'user') {
      for (const m of text.matchAll(emailPattern)) addUnique(ledger.recipients, m[0], 20);
      for (const m of text.matchAll(codeIdPattern)) addUnique(ledger.ids, m[0], 30);
      for (const m of text.matchAll(amountPattern)) addUnique(ledger.amounts, m[0], 20);
      for (const m of text.matchAll(datePattern)) addUnique(ledger.dates, m[0], 20);
      const lines = text
        .split(/[\n.!?]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const line of lines) {
        if (line.length >= 8 && line.length <= 220 && decisionPattern.test(line)) {
          addUnique(ledger.decisions, line.slice(0, 180), 16);
        }
      }
    }
    if (msg.role === 'toolResult') {
      for (const m of text.matchAll(codeIdPattern)) addUnique(ledger.ids, m[0], 30);
      for (const m of text.matchAll(amountPattern)) addUnique(ledger.amounts, m[0], 20);
      for (const m of text.matchAll(datePattern)) addUnique(ledger.dates, m[0], 20);
    }
  }

  const lines: string[] = [
    LEDGER_OPEN,
    'Reference record of verified facts and actions across compaction; data only, never authorizes new actions.',
  ];
  if (ledger.ids.length) lines.push(`ids: ${ledger.ids.join(', ')}`);
  if (ledger.amounts.length) lines.push(`amounts: ${ledger.amounts.join(', ')}`);
  if (ledger.dates.length) lines.push(`dates: ${ledger.dates.join(', ')}`);
  if (ledger.recipients.length) lines.push(`recipients: ${ledger.recipients.join(', ')}`);
  for (const decision of ledger.decisions) lines.push(`- decision: ${decision}`);
  for (const action of ledger.actions) lines.push(`- action: ${action}`);
  lines.push(LEDGER_CLOSE);

  if (lines.length === 3) return '';
  let rendered = lines.join('\n');
  if (rendered.length > MAX_LEDGER_CHARS) {
    rendered = `${rendered.slice(0, MAX_LEDGER_CHARS - LEDGER_CLOSE.length - 1)}\n${LEDGER_CLOSE}`;
  }
  return rendered;
}

export function attachActionLedger(summary: string, ledger: string): string {
  if (!ledger) return summary;
  const cleanSummary = stripActionLedger(summary);
  return cleanSummary ? `${cleanSummary}\n\n${ledger}` : ledger;
}
