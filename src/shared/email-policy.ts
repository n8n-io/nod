export const emailSecurityModes = ['tls', 'starttls', 'plain'] as const;
export type EmailSecurityMode = (typeof emailSecurityModes)[number];
export const emailSenderModes = ['allowlist', 'denylist'] as const;
export type EmailSenderMode = (typeof emailSenderModes)[number];

export const emailDropLabels = {
  not_on_allowlist: 'not on allowlist',
  on_denylist: 'on denylist',
  auth_failed: 'sender auth failed',
  auth_missing: 'sender auth missing',
  invalid_from: 'invalid From header',
  multi_from: 'multiple From addresses',
  bounce: 'bounce or delivery report',
  auto_submitted: 'auto-submitted message',
  bulk_or_list: 'mailing list or bulk mail',
  own_echo: 'own mailbox echo',
  rate_limited: 'rate limited',
  message_too_large: 'message too large',
  parse_failed: 'message parse failed',
} as const;
export type EmailDropReason = keyof typeof emailDropLabels;

export interface EmailSenderPolicy {
  ownerEmails: string[];
  mode: EmailSenderMode;
  allowlist: string[];
  denylist: string[];
}

const ctrl = /[\u0000-\u0008\u000a-\u001f\u007f]/;
const badChar = /[\u0000-\u001f\u007f\s]/;
const localAtom = /^[a-z0-9!#$%&'+/=?^_`{|}~-]+$/;
const domLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const tld = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const angle = /^[^<>@]*<([^<>]+)>$/;
const subjPrefix = /^(?:re|fwd|fw|aw|wg|sv)(?:\[\d+\]|\(\d+\))?:\s*/i;

const validDomain = (d: string) => {
  const p = d.split('.');
  return (
    d.length <= 253 && p.length >= 2 && p.every((l) => domLabel.test(l)) && tld.test(p.at(-1)!)
  );
};

export function normalizeEmailAddress(value: string): string | null {
  if (typeof value !== 'string' || ctrl.test(value)) return null;
  const s = value.trim().toLowerCase();
  const at = s.indexOf('@');
  if (!s || s.length > 254 || badChar.test(s) || at <= 0 || at !== s.lastIndexOf('@')) return null;
  const [local, domain] = [s.slice(0, at), s.slice(at + 1)];
  const ok = local.length <= 64 && local.split('.').every((p) => localAtom.test(p));
  return ok && validDomain(domain) ? s : null;
}

function parseRule(value: string): { rule: string; kind: 'address' | 'domain' } | null {
  if (typeof value !== 'string' || ctrl.test(value)) return null;
  const s = value.trim();
  if (s.includes('*')) return null;
  if (s.startsWith('@')) {
    const d = s.slice(1).toLowerCase();
    return validDomain(d) ? { rule: `@${d}`, kind: 'domain' } : null;
  }
  const addr = normalizeEmailAddress(angle.exec(s)?.[1] ?? s);
  return addr ? { rule: addr, kind: 'address' } : null;
}

export function parseSenderEntries(raw: string) {
  const valid = new Map<string, 'address' | 'domain'>();
  const invalid = new Set<string>();
  for (const seg of raw.match(/(?:"[^"]*"|<[^>]*>|[^,;\r\n])+/g) ?? []) {
    const s = seg.trim();
    for (const tok of (parseRule(s) ? [s] : s.split(/\s+/)).filter(Boolean)) {
      const p = parseRule(tok);
      if (p) valid.set(p.rule, p.kind);
      else invalid.add(tok);
    }
  }
  return { valid: [...valid].map(([rule, kind]) => ({ rule, kind })), invalid: [...invalid] };
}

export function classifyEmailSender(input: string, policy: EmailSenderPolicy) {
  const address = normalizeEmailAddress(input);
  if (!address) return { kind: 'invalid' as const, reason: 'invalid_from' as const };
  if (policy.ownerEmails.some((o) => normalizeEmailAddress(o) === address))
    return { kind: 'owner' as const, address };
  const deny = policy.mode === 'denylist';
  const dom = address.slice(address.indexOf('@'));
  const hit = (deny ? policy.denylist : policy.allowlist).some((e) => {
    const p = parseRule(e);
    return p && p.rule === (p.kind === 'address' ? address : dom);
  });
  const reason = deny ? ('on_denylist' as const) : ('not_on_allowlist' as const);
  return hit === deny
    ? { kind: 'blocked' as const, address, reason }
    : { kind: 'external_allowed' as const, address };
}

export function extractSubaddressTag(recipients: string[], mailboxAddress: string) {
  const mb = normalizeEmailAddress(mailboxAddress);
  if (!mb) return undefined;
  const [mLocal, mDom] = mb.split('@');
  for (const r of recipients) {
    const addr = normalizeEmailAddress(angle.exec(r.trim())?.[1] ?? r);
    const [local = '', dom] = addr?.split('@') ?? [];
    const plus = local.indexOf('+');
    if (dom === mDom && plus > 0 && local.slice(0, plus) === mLocal)
      return local.slice(plus + 1) || undefined;
  }
  return undefined;
}

export function replySubject(subject: string): string {
  let s = subject.replace(/\s+/g, ' ').trim();
  while (subjPrefix.test(s)) s = s.replace(subjPrefix, '').trim();
  return s ? `Re: ${s}` : 'Re:';
}
