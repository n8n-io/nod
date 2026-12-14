import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { addressParser, type Header } from 'postal-mime';
import { getDomain } from 'tldts';
import type { EmailConfig } from '../../shared/email-config.ts';
import {
  classifyEmailSender,
  normalizeEmailAddress,
  type EmailDropReason,
  type EmailSenderPolicy,
} from '../../shared/email-policy.ts';

export type DkimResolver = (name: string, type: string) => Promise<string[][]>;
export type HeaderVerdict =
  { reason: EmailDropReason } | { from: string; role: 'owner' | 'external'; verifyDkim: boolean };

const dns = new Resolver({ timeout: 3000, tries: 2 });
const reportRe = /^(?:multipart\/report|message\/delivery-status)(?:\s*;|$)/i;
const daemonRe = /(?:^|[\s<"])(?:mailer-daemon|postmaster)(?:@|[\s>"]|$)/i;
const hasTok = (v: string, t: string) =>
  v
    .toLowerCase()
    .split(/[\s,;]+/)
    .includes(t);
const uncomment = (v: string) => {
  while (/\([^()]*\)/.test(v)) v = v.replace(/\([^()]*\)/g, ' ');
  return v.trim();
};

function loopDrop(k: string, v: string): EmailDropReason | null {
  const t = v.trim();
  if (k === 'x-loop' && hasTok(v, 'nod')) return 'own_echo';
  if (k === 'return-path' && /^<\s*>$/.test(t)) return 'bounce';
  if (k === 'content-type' && reportRe.test(t))
    if (/^message\//i.test(t) || /report-type\s*=\s*"?delivery-status/i.test(v)) return 'bounce';
  if (k === 'auto-submitted' && !/^(?:no)?$/i.test(uncomment(v).split(';')[0]!.trim()))
    return 'auto_submitted';
  if (k === 'precedence' && /^(?:bulk|junk|list|auto[_-]reply)$/i.test(uncomment(v)))
    return 'bulk_or_list';
  if (
    (k === 'x-autoreply' && /^(?:yes|true)$/i.test(t)) ||
    (k === 'x-auto-response-suppress' && hasTok(v, 'all'))
  )
    return 'bulk_or_list';
  return null;
}

export const emailSecrets = (
  c: Pick<EmailConfig, 'imapUser' | 'imapPassword' | 'smtpUser' | 'smtpPassword'>,
) => [
  c.imapPassword,
  `\0${c.imapUser}\0${c.imapPassword}`,
  ...(c.smtpPassword ? [c.smtpPassword, `\0${c.smtpUser ?? ''}\0${c.smtpPassword}`] : []),
];

export function messageIds(value?: string): string[] {
  const b = [...(value ?? '').matchAll(/<([^<>]*)>/g)].map((m) => m[1]!.trim());
  const raw = b.length ? b : (value ?? '').trim().split(/\s+/);
  return raw.filter((id) => /^[^\s<>\u0000-\u001f\u007f]{1,998}$/.test(id));
}

export const messageKey = (id: string, from?: string) =>
  `em_${createHash('sha256')
    .update(from ? `${from}\0${id}` : id)
    .digest('hex')
    .slice(0, 48)}`;

const sameOrg = (a: string, b: string) => {
  if (a === b) return true;
  const org = getDomain(a, { allowPrivateDomains: true });
  return Boolean(org && org === getDomain(b, { allowPrivateDomains: true }));
};

function authenticate(
  headers: Header[],
  from: string,
  opt: { trustedAuthservId?: string; allowUnauthenticatedLocal: boolean },
): { reason: EmailDropReason } | { verifyDkim: boolean } {
  let fields = 0;
  const res: Array<{ m: string; r: string; p: Map<string, string> }> = [];
  for (const h of headers) {
    if (h.key === 'received') break;
    if (h.key !== 'authentication-results') continue;
    const [id = '', ...items] = uncomment(h.value).split(';');
    const authId = id.trim().split(/\s+/)[0]?.toLowerCase();
    if (opt.trustedAuthservId && authId !== opt.trustedAuthservId.toLowerCase()) continue;
    fields++;
    for (const item of items) {
      const m = /^\s*([a-z0-9_-]+)(?:\/\d+)?\s*=\s*([a-z0-9_-]+)(.*)$/i.exec(item);
      if (!m) continue;
      const p = new Map<string, string>();
      for (const [, k, v] of m[3]!.matchAll(/([a-z0-9_-]+\.[a-z0-9_-]+)\s*=\s*"?([^\s";]*)/gi))
        p.set(k!.toLowerCase(), v!);
      res.push({ m: m[1]!.toLowerCase(), r: m[2]!.toLowerCase(), p });
    }
  }
  const fromDom = from.slice(from.indexOf('@') + 1);
  const aligned = (v?: string) => {
    const a = (v ?? '').trim().replace(/^<|>$/g, '');
    const d = a
      .slice(a.lastIndexOf('@') + 1)
      .toLowerCase()
      .replace(/\.$/, '');
    return Boolean(d) && sameOrg(d, fromDom);
  };
  const failed = (m: string) => fields > 0 && res.some((e) => e.m === m && e.r === 'fail');
  const ok = ({ m, r, p }: (typeof res)[number]) => {
    if (r !== 'pass') return false;
    if (m === 'dmarc') return !p.get('header.from') || aligned(p.get('header.from'));
    if (failed('dmarc')) return false;
    if (m === 'dkim') return aligned(p.get('header.d') ?? p.get('header.i'));
    if (m === 'spf') return !failed('dkim') && aligned(p.get('smtp.mailfrom'));
    return m === 'auth' && normalizeEmailAddress(p.get('smtp.auth') ?? '') === from;
  };
  if (fields > 0 && res.some(ok)) return { verifyDkim: false };
  if (failed('dmarc')) return { reason: 'auth_failed' };
  if (!fields && opt.allowUnauthenticatedLocal) return { verifyDkim: false };
  if (headers.some((h) => h.key === 'dkim-signature')) return { verifyDkim: true };
  return { reason: fields ? 'auth_failed' : 'auth_missing' };
}

export function screenHeaders(
  headers: Header[],
  opt: {
    sentIds: ReadonlySet<string>;
    policy: EmailSenderPolicy;
    trustedAuthservId?: string;
    allowUnauthenticatedLocal: boolean;
  },
): HeaderVerdict {
  for (const h of headers) {
    const drop = loopDrop(h.key, h.value);
    if (drop) return { reason: drop };
    if (h.key === 'message-id' && messageIds(h.value).some((id) => opt.sentIds.has(id)))
      return { reason: 'own_echo' };
  }
  const froms = headers.filter((h) => h.key === 'from');
  const isReport = headers.some((h) => h.key === 'content-type' && reportRe.test(h.value.trim()));
  if (isReport && froms.some((h) => daemonRe.test(h.value))) return { reason: 'bounce' };
  const addrs = froms.length === 1 ? addressParser(froms[0]!.value) : [];
  if (froms.length > 1 || addrs.length > 1) return { reason: 'multi_from' };
  const from = addrs[0] && !addrs[0].group ? normalizeEmailAddress(addrs[0].address) : null;
  if (!from) return { reason: 'invalid_from' };
  const sender = classifyEmailSender(from, opt.policy);
  if (sender.kind === 'blocked') return { reason: sender.reason };
  const auth = authenticate(headers, from, opt);
  if ('reason' in auth) return auth;
  return {
    from,
    role: sender.kind === 'owner' ? 'owner' : 'external',
    verifyDkim: auth.verifyDkim,
  };
}

export async function verifyDkim(
  raw: Buffer,
  from: string,
  resolver: DkimResolver = (name) => dns.resolveTxt(name),
): Promise<'pass' | 'temperror' | 'fail'> {
  const { dkimVerify } = await import('mailauth/lib/dkim/verify');
  const fromDom = from.slice(from.indexOf('@') + 1);
  let lookups = 0;
  const { results } = await dkimVerify(raw, {
    strict: true,
    resolver: async (name, type) => {
      const dom = name.toLowerCase().split('._domainkey.')[1]?.replace(/\.$/, '');
      if (!dom || !sameOrg(dom, fromDom) || ++lookups > 5)
        throw Object.assign(new Error(`queryTxt ENOTFOUND ${name}`), { code: 'ENOTFOUND' });
      return resolver(name, type);
    },
  });
  const cands = results.filter(
    (r) => r.signingDomain && sameOrg(r.signingDomain.toLowerCase(), fromDom),
  );
  const ok = (r: (typeof cands)[number]) =>
    r.status.result === 'pass' &&
    !r.canonBodyLengthLimited &&
    /(?:^|[\s:])from(?:$|[\s:])/i.test(r.signingHeaders?.keys ?? '');
  if (cands.some(ok)) return 'pass';
  return cands.some((r) => r.status.result === 'temperror') ? 'temperror' : 'fail';
}

export function createRateLimit() {
  let hits: Array<{ at: number; sender: string }> = [];
  return {
    allows(sender: string) {
      hits = hits.filter((e) => e.at > Date.now() - 600_000);
      return hits.length < 20 && hits.filter((e) => e.sender === sender).length < 5;
    },
    count: (sender: string) => void hits.push({ at: Date.now(), sender }),
  };
}

export function formatEmailError(
  leg: 'IMAP' | 'SMTP',
  host: string,
  port: number,
  error: unknown,
  secrets: string[],
): string {
  const rec: Record<string, unknown> = error && typeof error === 'object' ? { ...error } : {};
  const f = (k: string) =>
    typeof rec[k] === 'string' || typeof rec[k] === 'number' ? String(rec[k]).trim() : '';
  const msg =
    error instanceof Error ? error.message.trim() : typeof error === 'string' ? error.trim() : '';
  const st = f('responseCode') || f('serverResponseCode') || f('responseStatus');
  const res = f('responseText') || f('response');
  const parts = [
    st && (/^\d+$/.test(st) ? `status ${st}` : st),
    f('code'),
    f('command') && `command ${f('command')}`,
    res && !msg.includes(res) ? res : '',
    msg,
  ];
  let out = (parts.filter(Boolean).join(' - ') || 'connection failed').replace(
    /(\bAUTH\s+PLAIN\s+)[A-Za-z0-9+/=]+/gi,
    '$1[redacted]',
  );
  const vars = new Set<string>();
  for (const s of secrets)
    for (const v of new Set([s, s.trim()])) {
      if (!v) continue;
      const b = Buffer.from(v).toString('base64');
      [v, encodeURIComponent(v), b, b.replace(/=+$/, '')].forEach((x) => vars.add(x));
    }
  const pats = [...vars]
    .sort((a, b) => b.length - a.length)
    .map((v) => {
      const e = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return v.length < 3 ? `(?<![\\p{L}\\p{N}])${e}(?![\\p{L}\\p{N}])` : e;
    });
  if (pats.length) out = out.replace(new RegExp(pats.join('|'), 'gu'), '[redacted]');
  out = out
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return `${leg} (${host}:${port}): ${out.slice(0, 400)}`;
}
