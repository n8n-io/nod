import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import nodemailer from 'nodemailer';
import { ChannelSetupFailure, type ChannelSetupVerifier } from '../../ports/channel-settings.ts';
import {
  emailConfigError,
  emailConfigFromEnvironment,
  emailConfigSummary,
  emailEnvKeys,
  type EmailConfig,
} from '../../shared/email-config.ts';
import type { EmailSecurityMode } from '../../shared/email-policy.ts';
import { emailSecrets, formatEmailError } from './security.ts';

type Ep = { port: number; security: EmailSecurityMode };
const net = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 15_000 };
const envKeys = new Set(emailEnvKeys);
const relayOnly = new Set(['smtpAuth', 'smtpUser', 'smtpPassword']);

export const createImapClient = (c: EmailConfig, extra: Partial<ImapFlowOptions> = {}) =>
  new ImapFlow({
    ...net,
    logger: false,
    host: c.imapHost,
    port: c.imapPort,
    secure: c.imapSecurity === 'tls',
    ...(c.imapSecurity !== 'tls' && { doSTARTTLS: c.imapSecurity === 'starttls' }),
    auth: { user: c.imapUser, pass: c.imapPassword },
    ...extra,
  });

export const createSmtpTransport = (
  c: EmailConfig,
  ep: Ep = { port: c.smtpPort, security: c.smtpSecurity },
  socketTimeout = 15_000,
) => {
  const sec = ep.security;
  const auth =
    c.smtpAuth && c.smtpUser && c.smtpPassword
      ? { auth: { user: c.smtpUser, pass: c.smtpPassword } }
      : {};
  return nodemailer.createTransport({
    ...net,
    socketTimeout,
    logger: false,
    debug: false,
    host: c.smtpHost,
    port: ep.port,
    secure: sec === 'tls',
    ...(sec === 'starttls' && { requireTLS: true }),
    ...(sec === 'plain' && { ignoreTLS: true }),
    ...auth,
  });
};

function toEnvironment(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new ChannelSetupFailure('invalid_input', 'The email setup input is missing or invalid.');
  const raw = input as Record<string, unknown>;
  const relay = raw.smtpSeparate === true;
  const env: Record<string, string> = { EMAIL_ENABLED: 'true', EMAIL_SMTP_SEPARATE: String(relay) };
  for (const [k, v] of Object.entries(raw)) {
    const key =
      k === 'ownerEmails'
        ? 'EMAIL_OWNER_ADDRESSES'
        : `EMAIL_${k.replace(/[A-Z]/g, '_$&').toUpperCase()}`;
    if (!envKeys.has(key) || key === 'EMAIL_ENABLED' || v === undefined) continue;
    const isStrArr = Array.isArray(v) && v.every((x) => typeof x === 'string');
    const isPrim =
      typeof v === 'string' ||
      typeof v === 'boolean' ||
      (typeof v === 'number' && Number.isInteger(v));
    if (!isPrim && !isStrArr)
      throw new ChannelSetupFailure('invalid_input', `The email setup field ${k} is invalid.`);
    if (relayOnly.has(k) && !relay) continue;
    if ((k === 'smtpUser' || k === 'smtpPassword') && raw.smtpAuth === false) continue;
    const text = Array.isArray(v) ? v.join(',') : String(v);
    if (text !== '') env[key] = text;
  }
  if (!relay && !env.EMAIL_SMTP_HOST && env.EMAIL_IMAP_HOST)
    env.EMAIL_SMTP_HOST = env.EMAIL_IMAP_HOST.trim().replace(/^imap\./i, 'smtp.');
  return { raw, env };
}

export function createEmailSetupVerifier(): ChannelSetupVerifier {
  return {
    async verify(provider, input) {
      if (provider !== 'email') throw new ChannelSetupFailure('invalid_input');
      const { raw, env } = toEnvironment(input);
      const { config, missing } = emailConfigFromEnvironment(env);
      if (!config) throw new ChannelSetupFailure('invalid_input', emailConfigError(missing));
      const secrets = emailSecrets(config);
      const trySmtp = async (ep: Ep) => {
        const t = createSmtpTransport(config, ep);
        try {
          await t.verify();
          return { ep, err: '', auth: false };
        } catch (e) {
          const auth = (e as { code?: unknown } | null)?.code === 'EAUTH';
          return { ep, err: formatEmailError('SMTP', config.smtpHost, ep.port, e, secrets), auth };
        } finally {
          t.close();
        }
      };
      const tryImap = async () => {
        const c = createImapClient(config, { disableAutoIdle: true });
        c.on('error', () => {});
        try {
          await c.connect();
          const mb = await c.mailboxOpen(config.imapFolder);
          if (mb.readOnly || (mb.permanentFlags && !mb.permanentFlags.has('\\Deleted')))
            throw new Error(`folder ${config.imapFolder} is read-only; Nod cannot remove mail`);
          await c.logout().catch(() => {});
          return '';
        } catch (e) {
          return formatEmailError('IMAP', config.imapHost, config.imapPort, e, secrets);
        } finally {
          c.close();
        }
      };
      const p = typeof raw.smtpPort === 'number' ? raw.smtpPort : undefined;
      const im = raw.imapSecurity as EmailSecurityMode | undefined;
      const def = p === 465 ? 'tls' : p === 25 && im === 'plain' ? 'plain' : 'starttls';
      const sec =
        (raw.smtpSecurity as EmailSecurityMode | undefined) ??
        (p === undefined ? (im ?? 'tls') : def);
      const first: Ep = config.smtpSeparate
        ? { port: config.smtpPort, security: config.smtpSecurity }
        : { port: p ?? (sec === 'tls' ? 465 : sec === 'starttls' ? 587 : 25), security: sec };
      const fb = !config.smtpSeparate && p === undefined && first.security === 'tls';
      const [imapErr, smtp] = await Promise.all([
        tryImap(),
        trySmtp(first).then((r) =>
          r.err && !r.auth && fb ? trySmtp({ port: 587, security: 'starttls' }) : r,
        ),
      ]);
      if (imapErr || smtp.err)
        throw new ChannelSetupFailure(
          'verification_failed',
          [imapErr, smtp.err].filter(Boolean).join(' '),
        );
      env.EMAIL_SMTP_PORT = String(smtp.ep.port);
      env.EMAIL_SMTP_SECURITY = smtp.ep.security;
      const summary = {
        provider: 'email' as const,
        enabled: true,
        mode: 'imap_smtp' as const,
        accountName: config.fromName,
        accountHandle: config.address,
        email: emailConfigSummary({
          ...config,
          smtpPort: smtp.ep.port,
          smtpSecurity: smtp.ep.security,
        }),
      };
      return { environment: env, summary };
    },
  };
}
