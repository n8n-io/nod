import { isIP } from 'node:net';
import type { EmailChannelSummary } from './contracts.ts';
import {
  emailSecurityModes,
  emailSenderModes,
  normalizeEmailAddress,
  parseSenderEntries,
} from './email-policy.ts';

export interface EmailConfig extends Omit<EmailChannelSummary, 'allowUnauthenticatedLocal'> {
  imapPassword: string;
  smtpPassword?: string;
  allowUnauthenticatedLocal: boolean;
}

export const emailEnvKeys =
  'EMAIL_ENABLED EMAIL_ADDRESS EMAIL_IMAP_HOST EMAIL_IMAP_PORT EMAIL_IMAP_SECURITY EMAIL_IMAP_USER EMAIL_IMAP_PASSWORD EMAIL_IMAP_FOLDER EMAIL_SMTP_SEPARATE EMAIL_SMTP_HOST EMAIL_SMTP_PORT EMAIL_SMTP_SECURITY EMAIL_SMTP_AUTH EMAIL_SMTP_USER EMAIL_SMTP_PASSWORD EMAIL_FROM_NAME EMAIL_FROM_ADDRESS EMAIL_REPLY_TO EMAIL_MAX_OUTBOUND_MB EMAIL_OWNER_ADDRESSES EMAIL_SENDER_MODE EMAIL_ALLOWLIST EMAIL_DENYLIST EMAIL_TRUSTED_AUTHSERV_ID EMAIL_ALLOW_UNAUTHENTICATED_LOCAL'.split(
    ' ',
  );

const ctrl = /[\u0000-\u001f\u007f]/;
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const host = (v: string) => {
  const u = /^\[.*\]$/.test(v) ? v.slice(1, -1) : v;
  return isIP(u) ? u : v.length <= 253 && v.split('.').every((l) => label.test(l)) ? v : null;
};

export function emailConfigFromEnvironment(env: Record<string, string | undefined>): {
  status: 'disabled' | 'setup_required' | 'configured';
  missing: string[];
  config?: EmailConfig;
} {
  if (env.EMAIL_ENABLED !== 'true') return { status: 'disabled', missing: [] };
  const bad = new Set(
    Object.keys(env).filter((k) => k.startsWith('EMAIL_') && (env[k]?.length ?? 0) > 8192),
  );
  const ok = <T>(k: string, v: T | null, fb: T): T => (v !== null ? v : (bad.add(k), fb));
  const raw = (k: string) => env[k]?.trim() ?? '';
  const str = (k: string, max: number, fb = '', trim = true) => {
    const v = (trim ? raw(k) : (env[k] ?? '')) || fb;
    return ok(k, v && v.length <= max && !ctrl.test(v) ? v : null, '');
  };
  const flag = (k: string, fb: boolean) => {
    const v = raw(k) || String(fb);
    return ok(k, v === 'true' ? true : v === 'false' ? false : null, fb);
  };
  const pick = <T extends string>(k: string, opts: readonly T[], fb: T) =>
    ok(k, opts.find((o) => o === (raw(k) || fb)) ?? null, fb);
  const int = (k: string, fb: number, max: number) => {
    const v = raw(k) || String(fb);
    return ok(k, /^\d+$/.test(v) && +v >= 1 && +v <= max ? +v : null, 0);
  };
  const addr = (k: string, fb: string | null) => {
    const v = raw(k) ? normalizeEmailAddress(raw(k)) : fb;
    return ok(k, v !== null && v.length <= 200 ? v : null, '');
  };
  const list = (k: string) => {
    const e = parseSenderEntries(raw(k));
    return ok(k, e.invalid.length || e.valid.length > 200 ? null : e.valid.map((x) => x.rule), []);
  };

  const address = addr('EMAIL_ADDRESS', null);
  const imapHost = ok('EMAIL_IMAP_HOST', host(raw('EMAIL_IMAP_HOST')), '');
  const imapSecurity = pick('EMAIL_IMAP_SECURITY', emailSecurityModes, 'tls');
  const imapUser = str('EMAIL_IMAP_USER', 320);
  const imapPassword = str('EMAIL_IMAP_PASSWORD', 8192, '', false);
  const smtpSeparate = flag('EMAIL_SMTP_SEPARATE', false);
  const smtpSecurity = pick('EMAIL_SMTP_SECURITY', emailSecurityModes, 'starttls');
  const smtpAuth = flag('EMAIL_SMTP_AUTH', true) || !smtpSeparate;
  const fromAddress = addr('EMAIL_FROM_ADDRESS', address);
  const replyTo = addr('EMAIL_REPLY_TO', smtpSeparate && fromAddress !== address ? address : '');
  const owners = parseSenderEntries(raw('EMAIL_OWNER_ADDRESSES'));
  const ownerOk =
    !owners.invalid.length &&
    owners.valid.length > 0 &&
    owners.valid.length <= 50 &&
    owners.valid.every((e) => e.kind === 'address' && e.rule !== address && e.rule !== fromAddress);
  const auth = raw('EMAIL_TRUSTED_AUTHSERV_ID');
  const authOk = auth.length <= 255 && !/[\s;\u0000-\u001f\u007f]/.test(auth);
  const smtpDefPort = smtpSecurity === 'tls' ? 465 : smtpSecurity === 'starttls' ? 587 : 25;

  const config: EmailConfig = {
    address,
    imapHost,
    imapPort: int('EMAIL_IMAP_PORT', imapSecurity === 'tls' ? 993 : 143, 65535),
    imapSecurity,
    imapUser,
    imapPassword,
    imapFolder: str('EMAIL_IMAP_FOLDER', 255, 'INBOX'),
    smtpSeparate,
    smtpHost: ok(
      'EMAIL_SMTP_HOST',
      host(raw('EMAIL_SMTP_HOST') || (smtpSeparate ? '' : imapHost)),
      '',
    ),
    smtpPort: int('EMAIL_SMTP_PORT', smtpDefPort, 65535),
    smtpSecurity,
    smtpAuth,
    ...(smtpAuth && {
      smtpUser: str('EMAIL_SMTP_USER', 320, smtpSeparate ? '' : imapUser),
      smtpPassword: str('EMAIL_SMTP_PASSWORD', 8192, smtpSeparate ? '' : imapPassword, false),
    }),
    fromName: str('EMAIL_FROM_NAME', 200, 'Nod'),
    fromAddress,
    ...(replyTo && { replyTo }),
    maxOutboundMb: int('EMAIL_MAX_OUTBOUND_MB', 20, 100),
    ownerEmails: ok('EMAIL_OWNER_ADDRESSES', ownerOk ? owners.valid.map((e) => e.rule) : null, []),
    senderMode: pick('EMAIL_SENDER_MODE', emailSenderModes, 'allowlist'),
    allowlist: list('EMAIL_ALLOWLIST'),
    denylist: list('EMAIL_DENYLIST'),
    ...(auth && { trustedAuthservId: ok('EMAIL_TRUSTED_AUTHSERV_ID', authOk ? auth : null, '') }),
    allowUnauthenticatedLocal: flag('EMAIL_ALLOW_UNAUTHENTICATED_LOCAL', false),
  };
  return bad.size
    ? { status: 'setup_required', missing: [...bad] }
    : { status: 'configured', missing: [], config };
}

export const emailConfigError = (missing: string[]) =>
  missing
    .map((n) =>
      n === 'EMAIL_OWNER_ADDRESSES'
        ? 'EMAIL_OWNER_ADDRESSES must list 1 to 50 exact email addresses that differ from the mailbox and From address.'
        : `${n} is missing or invalid.`,
    )
    .join(' ');

export const emailConfigSummary = ({
  imapPassword: _i,
  smtpPassword: _s,
  ...summary
}: EmailConfig): EmailChannelSummary => summary;
