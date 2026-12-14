import { useState, type ComponentProps, type FormEvent } from 'react';
import type { ChannelDiagnostics, EmailChannelSummary } from '../../shared/contracts';
import {
  emailDropLabels,
  normalizeEmailAddress,
  parseSenderEntries,
  type EmailDropReason,
  type EmailSenderMode,
} from '../../shared/email-policy';
import { formatDateTime } from '../lib/date-format';
import { sessionStore } from '../lib/session';
import { Button, Field, Input, Notice } from './ui';

type Ex = ComponentProps<typeof Input> & { hint?: string };
type Common = { busy: boolean; ready: boolean; error: string };
const num: Ex = { inputMode: 'numeric', pattern: '[0-9]{1,5}' };
const reqNum: Ex = { ...num, required: true };
const mbEx: Ex = { ...num, pattern: '[0-9]{1,3}', required: true };
const userEx: Ex = { required: true, autoComplete: 'username' };
const pw = (req: boolean, hint?: string): Ex => ({
  type: 'password',
  autoComplete: 'new-password',
  required: req,
  hint,
});

const f = (name: string, label: string, val = '', ph?: string, ex?: Ex) => {
  const { hint, ...p } = ex ?? {};
  return (
    <Field key={String(p.key ?? name)} label={label} hint={hint}>
      <Input name={name} spellCheck={false} defaultValue={val} placeholder={ph} {...p} />
    </Field>
  );
};

const sec = (name: string, val: string, auto = false) => (
  <Field label="Security">
    <select className="input" name={name} defaultValue={val}>
      {auto && <option value="">Auto</option>}
      <option value="tls">TLS</option>
      <option value="starttls">STARTTLS</option>
      <option value="plain">None</option>
    </select>
  </Field>
);

export function emailActivityText(last?: string | null, d?: ChannelDiagnostics) {
  const at = [d?.lastReceivedAt, last]
    .filter((v): v is string => Boolean(v) && !Number.isNaN(Date.parse(v!)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const rows = Object.entries(d?.rejected ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const n = rows.reduce((s, [, c]) => s + c, 0);
  const lbs = [...new Set(rows.map(([r]) => emailDropLabels[r as EmailDropReason] ?? 'policy'))];
  const rej = n
    ? ` · ${n} rejected (${lbs.slice(0, 2).join(', ')}${lbs.length > 2 ? ', …' : ''})`
    : '';
  return (at ? `Last received: ${formatDateTime(at)}` : 'No emails received yet') + rej;
}

function readPolicy(fd: FormData) {
  const list = (k: string) => {
    const r = parseSenderEntries(String(fd.get(k) ?? ''));
    return [...r.valid.map((e) => e.rule), ...r.invalid];
  };
  const senderMode = (
    fd.get('senderMode') === 'denylist' ? 'denylist' : 'allowlist'
  ) as EmailSenderMode;
  return {
    ownerEmails: list('owners'),
    senderMode,
    allowlist: list('allow'),
    denylist: list('deny'),
  };
}

function PolicyFields({ cur }: { cur?: EmailChannelSummary }) {
  const [mode, setMode] = useState<EmailSenderMode>(cur?.senderMode ?? 'allowlist');
  const [allow, deny] = [cur?.allowlist.join(', ') ?? '', cur?.denylist.join(', ') ?? ''];
  const isAllow = mode === 'allowlist';
  const def = sessionStore.getSnapshot().session?.user?.email ?? '';
  const owners = cur ? cur.ownerEmails.join(', ') : (normalizeEmailAddress(def) ?? '');
  const oEx: Ex = { required: true, hint: 'Exact addresses for two-way chat, comma-separated.' };
  const lEx: Ex = { key: mode, hint: 'Comma-separated addresses or @domain.com rules.' };
  const lbl = isAllow ? 'Allowed senders' : 'Blocked senders';
  const onMode = (e: FormEvent<HTMLSelectElement>) =>
    setMode(e.currentTarget.value as EmailSenderMode);
  return (
    <div className="email-section" data-analytics-private>
      {f('owners', 'Your email addresses', owners, 'you@example.com', oEx)}
      <Field label="Other senders" hint="Arrive as untrusted inbound mail; never auto-replied.">
        <select className="input" name="senderMode" value={mode} onChange={onMode}>
          <option value="allowlist">Allowlist (recommended)</option>
          <option value="denylist">Denylist</option>
        </select>
      </Field>
      {!isAllow && (
        <Notice kind="info">
          Anyone not blocked reaches Nod as untrusted data. Approval rules still apply.
        </Notice>
      )}
      <input type="hidden" name={isAllow ? 'deny' : 'allow'} value={isAllow ? deny : allow} />
      {f(isAllow ? 'allow' : 'deny', lbl, isAllow ? allow : deny, 'alice@acme.com, @acme.com', lEx)}
    </div>
  );
}

function buildPayload(fd: FormData, cur?: EmailChannelSummary) {
  const raw = (k: string) => String(fd.get(k) ?? '');
  const str = (k: string) => raw(k).trim();
  const sep = Boolean(str('smtpHost') || str('smtpUser') || raw('smtpPassword'));
  const { ownerEmails, senderMode, allowlist, denylist } = cur ?? readPolicy(fd);
  const out: Record<string, unknown> = {
    ownerEmails,
    senderMode,
    allowlist,
    denylist,
    imapFolder: str('imapFolder') || 'INBOX',
    smtpSeparate: sep,
  };
  for (const k of ['address', 'imapHost', 'imapSecurity', 'imapUser', 'smtpSecurity'])
    if (str(k)) out[k] = str(k);
  for (const k of ['fromName', 'fromAddress', 'replyTo']) if (str(k)) out[k] = str(k);
  for (const k of ['imapPort', 'smtpPort', 'maxOutboundMb']) if (str(k)) out[k] = Number(str(k));
  if (raw('imapPassword')) out.imapPassword = raw('imapPassword');
  if (sep) {
    out.smtpHost = str('smtpHost') || str('imapHost');
    out.smtpAuth = Boolean(str('smtpUser'));
    if (str('smtpUser')) out.smtpUser = str('smtpUser');
    if (str('smtpUser') && raw('smtpPassword')) out.smtpPassword = raw('smtpPassword');
  }
  if (cur?.trustedAuthservId) out.trustedAuthservId = cur.trustedAuthservId;
  if (cur?.allowUnauthenticatedLocal) out.allowUnauthenticatedLocal = true;
  return out;
}

export function EmailServerForm(
  props: Omit<Common, 'error'> & {
    error?: string;
    initial?: EmailChannelSummary;
    onCancel?: () => void;
    onSubmit(payload: object, form: HTMLFormElement): void;
  },
) {
  const { initial: cur, busy, ready, error, onCancel, onSubmit } = props;
  const sep = cur?.smtpSeparate;
  const sUser = sep ? cur.smtpUser : '';
  const fromAddr = cur && cur.fromAddress !== cur.address ? cur.fromAddress : '';
  const replyAddr = cur?.replyTo && cur.replyTo !== cur.address ? cur.replyTo : '';
  const note = sep
    ? cur.smtpHost
    : `SMTP ${cur?.smtpPort ?? 'auto'} · ${cur?.imapFolder ?? 'INBOX'}`;
  const mail: Ex = { type: 'email' };
  const addrEx: Ex = { type: 'email', required: true, autoFocus: !cur };
  const imapPw = pw(!cur, cur ? 'Re-enter if host or user changed.' : undefined);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!busy && ready) onSubmit(buildPayload(new FormData(e.currentTarget), cur), e.currentTarget);
  };
  return (
    <form data-analytics-private onSubmit={submit}>
      <fieldset className="email-form" disabled={busy}>
        {f('address', 'Mailbox address', cur?.address, 'nod@example.com', addrEx)}
        <div className="email-server-row">
          {f('imapHost', 'IMAP host', cur?.imapHost, 'imap.example.com', { required: true })}
          {f('imapPort', 'Port', String(cur?.imapPort ?? 993), '', reqNum)}
          {sec('imapSecurity', cur?.imapSecurity ?? 'tls')}
        </div>
        <div className="email-pair">
          {f('imapUser', 'Username', cur?.imapUser, 'nod@example.com', userEx)}
          {f('imapPassword', 'Password', '', cur ? 'Leave blank to keep' : 'Password', imapPw)}
        </div>
        <details className="email-details" open={Boolean(sep)}>
          <summary>
            SMTP &amp; advanced<span>{note}</span>
          </summary>
          <div>
            <div className="email-server-row">
              {f('smtpHost', 'SMTP host', sep ? cur.smtpHost : '', 'Same as IMAP')}
              {f('smtpPort', 'Port', cur ? String(cur.smtpPort) : '', 'Auto', num)}
              {sec('smtpSecurity', cur?.smtpSecurity ?? '', !cur)}
            </div>
            <div className="email-pair">
              {f('smtpUser', 'SMTP username', sUser, 'Same login or no auth')}
              {f('smtpPassword', 'SMTP password', '', sUser ? 'Keep' : 'Relay password', pw(false))}
              {f('fromName', 'From display name', cur?.fromName, 'Nod')}
              {f('fromAddress', 'From address', fromAddr, cur?.address || 'nod@example.com', mail)}
              {f('replyTo', 'Reply-To', replyAddr, cur?.address || 'Inbound mailbox', mail)}
              {f('imapFolder', 'Mailbox folder', cur?.imapFolder ?? 'INBOX', 'INBOX')}
              {f('maxOutboundMb', 'Max size (MB)', String(cur?.maxOutboundMb ?? 20), '20', mbEx)}
            </div>
          </div>
        </details>
        {!cur && <PolicyFields />}
        {error && <Notice>{error}</Notice>}
        <div className="channel-wizard-actions">
          {onCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={busy || !ready}>
            {busy ? 'Verifying…' : cur ? 'Verify & save' : 'Verify & connect'}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

export function EmailManage(
  props: Common & {
    email?: EmailChannelSummary;
    channel: { error?: string; lastMessageAt?: string | null; diagnostics?: ChannelDiagnostics };
    onSave(payload: object, policyOnly?: boolean): Promise<boolean>;
    onReconnect(): void;
  },
) {
  const { email, channel, busy, ready, error, onSave, onReconnect } = props;
  const save = (p: object, form: HTMLFormElement, policy?: boolean) =>
    void onSave(p, policy).then((ok) => {
      const d = ok ? form.closest('details') : null;
      if (d) d.open = false;
    });
  const savePol = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    save(readPolicy(new FormData(e.currentTarget)), e.currentTarget, true);
  };
  const notice = channel.error || error;
  const key = JSON.stringify(email);
  return (
    <div className="email-section" data-analytics-private>
      {notice && <Notice>{notice}</Notice>}
      <p className="email-muted">
        {emailActivityText(channel.lastMessageAt, channel.diagnostics)}
        {channel.diagnostics?.uidplusUnsupported &&
          ' · IMAP lacks UIDPLUS; handled mail is marked deleted.'}
      </p>
      {email && (
        <>
          <details className="email-details">
            <summary>
              Edit senders<span>{`${email.senderMode} · ${email[email.senderMode].length}`}</span>
            </summary>
            <form key={key} onSubmit={savePol}>
              <PolicyFields cur={email} />
              <div className="channel-wizard-actions">
                <Button type="submit" size="sm" disabled={busy || !ready}>
                  {busy ? 'Saving…' : 'Save senders'}
                </Button>
              </div>
            </form>
          </details>
          <details className="email-details">
            <summary>
              Mail servers<span>{email.smtpSeparate ? 'separate relay' : 'same server'}</span>
            </summary>
            <EmailServerForm key={key} initial={email} busy={busy} ready={ready} onSubmit={save} />
          </details>
        </>
      )}
      <div className="dialog-actions app-manage-actions">
        <Button variant="outline" size="sm" disabled={busy} onClick={onReconnect}>
          Reconnect
        </Button>
      </div>
    </div>
  );
}
