import { randomUUID } from 'node:crypto';
import type { ImapFlow } from 'imapflow';
import PostalMime from 'postal-mime';
import type { ChannelSession, ChannelSessionStore } from '../../ports/channel-session.ts';
import {
  MessagingAttachmentError,
  MessagingConnectionError,
  type InboundAcceptResult,
  type InboundMessage,
  type MessagingChannel,
  type MessagingTransport,
} from '../../ports/messaging.ts';
import type { ChannelDiagnostics } from '../../shared/contracts.ts';
import { emailConfigFromEnvironment } from '../../shared/email-config.ts';
import {
  normalizeEmailAddress,
  replySubject,
  type EmailDropReason,
} from '../../shared/email-policy.ts';
import { parseInboundEmail } from './content.ts';
import { renderEmailBodies } from './format.ts';
import {
  createRateLimit,
  emailSecrets,
  formatEmailError,
  messageKey,
  screenHeaders,
  verifyDkim,
  type DkimResolver,
} from './security.ts';
import { createImapClient, createSmtpTransport } from './settings.ts';

const maxRawBytes = 55 * 1024 * 1024;
const ctrl = /[\u0000-\u001f\u007f]+/g;
const noop = () => {};
const receive = async () => ({ status: 404, body: { error: 'Email does not use a webhook.' } });
const react = async () => 'unsupported' as const;

export interface EmailTransportOptions {
  environment: Record<string, string | undefined>;
  store: ChannelSessionStore;
  onDrop?: (drop: { reason: EmailDropReason; suppressed: number }) => void;
  resolveDkimTxt?: DkimResolver;
}
type ThreadRec = { rfcMessageId: string; subject: string; references: string[] };
type Cursor = {
  mailboxKey: string;
  uidValidity: string;
  lastUid: number;
  deferred: Array<[number, number]>;
};

const supports = (c: ImapFlow, cap: string) =>
  c.capabilities.has(cap) ||
  c.enabled.has('IMAP4REV2') ||
  (c.capabilities.has('IMAP4rev2') && !c.capabilities.has('IMAP4rev1'));

const trim = <T>(
  c: { size: number; keys(): IterableIterator<T>; delete(k: T): unknown },
  n: number,
) => {
  while (c.size > n) c.delete(c.keys().next().value!);
};

function newThreadSubject(text: string): string {
  const line = text
    .split('\n')
    .map((l) =>
      l
        .replace(/^\s*(?:```.*|(?:[#>*+-]|\d+[.)])\s*)+/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[*_`~]/g, '')
        .replace(ctrl, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .find(Boolean);
  const c = Array.from(line ?? '');
  return !c.length
    ? 'Update from Nod'
    : c.length <= 96
      ? line!
      : `${c.slice(0, 95).join('').trimEnd()}…`;
}

export function createEmailTransport(options: EmailTransportOptions): MessagingTransport {
  const parsed = emailConfigFromEnvironment(options.environment);
  const diag: ChannelDiagnostics = { lastReceivedAt: null, rejected: {} };
  const rawCfg = parsed.config;
  const rawPolicy = rawCfg && {
    ownerEmails: rawCfg.ownerEmails,
    mode: rawCfg.senderMode,
    allowlist: rawCfg.allowlist,
    denylist: rawCfg.denylist,
  };
  let available = parsed.status === 'setup_required' ? false : (undefined as boolean | undefined);
  let error: string | undefined;
  const snapshot = (): MessagingChannel[] => [
    {
      id: 'email',
      status: parsed.status,
      missing: parsed.missing,
      ...(rawCfg && { accountId: rawCfg.address }),
      allowedSenderIds: rawCfg ? [...rawCfg.ownerEmails] : [],
      ...(rawPolicy && { externalPolicy: rawPolicy }),
      supportsAttachments: true,
      ...(available !== undefined && { available }),
      ...(error && { error }),
      diagnostics: { ...diag, rejected: { ...diag.rejected } },
    },
  ];
  if (!rawCfg || !rawPolicy) {
    const post = async () => {
      throw new Error('Email channel is not configured.');
    };
    return {
      channels: snapshot(),
      poll: async () => {},
      receive,
      post,
      react,
      close: async () => {},
    };
  }
  const [cfg, policy] = [rawCfg, rawPolicy];

  const mailboxKey = `${cfg.imapHost.toLowerCase()}:${cfg.imapPort}:${cfg.imapUser}:${cfg.imapFolder}`;
  const secrets = emailSecrets(cfg);
  const imapErr = (e: unknown) => formatEmailError('IMAP', cfg.imapHost, cfg.imapPort, e, secrets);
  const rateLimit = createRateLimit();
  const lifetime = new AbortController();
  const dropThrottle = new Map<EmailDropReason, { at: number; suppressed: number }>();
  const threads = new Map<string, ThreadRec>();
  let cursor: Cursor = { mailboxKey, uidValidity: '', lastUid: 0, deferred: [] };
  let sentIds = new Set<string>();
  let session: Promise<ChannelSession> | undefined;
  let client: ImapFlow | undefined;
  let transporter: ReturnType<typeof createSmtpTransport> | undefined;
  let listener: (() => void) | undefined;
  let closed = false;
  let dirty = true;
  let delRefused = false;
  let [lastScanAt, failures, retryAt, defDelay, defAt] = [0, 0, 0, 1000, 0];
  let cmdErr: unknown;

  const recordDrop = (reason: EmailDropReason) => {
    diag.rejected![reason] = (diag.rejected![reason] ?? 0) + 1;
    const now = Date.now();
    const last = dropThrottle.get(reason);
    if (last && now - last.at < 60_000) return void last.suppressed++;
    dropThrottle.set(reason, { at: now, suppressed: 0 });
    options.onDrop?.({ reason, suppressed: last?.suppressed ?? 0 });
  };
  const backoff = () => (retryAt = Date.now() + Math.min(60_000, 1000 * 2 ** failures++));
  const remember = (k: string, r: ThreadRec) => (
    threads.delete(k),
    threads.set(k, r),
    trim(threads, 500)
  );
  const saveState = (cs: ChannelSession) =>
    cs.set({ state: JSON.stringify({ cursor, sentIds: [...sentIds], threads: [...threads] }) });

  const openSession = () =>
    (session ??= (async () => {
      const cs = await options.store.open();
      try {
        const raw = JSON.parse((await cs.get('state')) ?? 'null') as {
          cursor?: Cursor;
          sentIds?: string[];
          threads?: Array<[string, ThreadRec]>;
        } | null;
        if (raw?.cursor?.mailboxKey === mailboxKey) cursor = { ...cursor, ...raw.cursor };
        if (Array.isArray(raw?.sentIds)) sentIds = new Set(raw.sentIds.slice(-2000));
        if (Array.isArray(raw?.threads))
          raw.threads.slice(-500).forEach(([k, r]) => threads.set(k, r));
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
      }
      return cs;
    })().catch((err: unknown) => ((session = undefined), Promise.reject(err))));

  function lost(c: ImapFlow, err?: unknown) {
    if (client !== c) return;
    client = undefined;
    c.close();
    dirty = true;
    available = false;
    error = imapErr(err ?? 'connection closed');
    backoff();
  }

  async function connect() {
    const warn = (e: { err?: unknown }) => (cmdErr = e.err);
    const next = createImapClient(cfg, {
      logger: { debug: noop, info: noop, error: noop, warn },
      autoIdleDelay: 1000,
      maxIdleTime: 50_000,
      socketTimeout: 60_000,
      maxLiteralSize: maxRawBytes + 1024 * 1024,
      maxResponseSize: maxRawBytes + 2 * 1024 * 1024,
    });
    next.on('error', (e: unknown) => lost(next, e));
    next.on('close', () => lost(next));
    next.on('exists', () => client === next && ((dirty = true), listener?.()));
    try {
      await next.connect();
      await next.mailboxOpen(cfg.imapFolder);
    } catch (e) {
      next.close();
      throw e;
    }
    if (closed) return (next.close(), undefined);
    client = next;
    available = true;
    error = undefined;
    diag.uidplusUnsupported = supports(next, 'UIDPLUS') ? undefined : true;
    dirty = true;
    return next;
  }

  async function handle(
    active: ImapFlow,
    uid: number,
    size: number,
    accept: (m: InboundMessage) => Promise<InboundAcceptResult>,
  ): Promise<'done' | 'defer' | 'stop'> {
    const reject = (r: EmailDropReason) => (recordDrop(r), 'done' as const);
    if (size > maxRawBytes) return reject('message_too_large');
    const head = await active.fetchOne(String(uid), { headers: true }, { uid: true });
    if (!head || !head.headers) return 'done';
    const headers = await PostalMime.parse(head.headers).then(
      (p) => p.headers,
      () => null,
    );
    if (!headers) return reject('parse_failed');
    const verdict = screenHeaders(headers, {
      sentIds,
      policy,
      ...(cfg.trustedAuthservId && { trustedAuthservId: cfg.trustedAuthservId }),
      allowUnauthenticatedLocal: cfg.allowUnauthenticatedLocal,
    });
    if ('reason' in verdict) return reject(verdict.reason);
    const { from, role } = verdict;
    if (role === 'external' && !rateLimit.allows(from)) return reject('rate_limited');
    const full = await active.fetchOne(
      String(uid),
      { source: { maxLength: maxRawBytes + 1 } },
      { uid: true },
    );
    if (!full || !full.source) return 'done';
    if (full.source.length > maxRawBytes) return reject('message_too_large');
    if (verdict.verifyDkim) {
      const dkim = await verifyDkim(full.source, from, options.resolveDkimTxt);
      if (dkim === 'temperror') return 'defer';
      if (dkim === 'fail') return reject('auth_failed');
    }
    let email;
    try {
      email = await parseInboundEmail({
        raw: full.source,
        mailboxAddress: cfg.address,
        senderRole: role,
      });
    } catch (e) {
      return reject(e instanceof MessagingAttachmentError ? 'message_too_large' : 'parse_failed');
    }
    if (!email.text && !email.attachments.length && !email.promptContext)
      return reject('parse_failed');
    const key = messageKey(email.messageId ?? messageKey(full.source.toString('base64')), from);
    const outcome = await accept({
      channelId: 'email',
      accountId: cfg.address,
      senderId: from,
      senderRole: role,
      messageId: key,
      threadId: from,
      text: email.text,
      ...(email.promptContext && { promptContext: email.promptContext }),
      ...(role === 'owner' && email.replyTo && { replyToMessageId: messageKey(email.replyTo) }),
      ...(email.attachments.length && { attachments: email.attachments }),
      sentAt: email.sentAt,
    });
    if (outcome === 'aborted') return 'stop';
    if (outcome === 'rejected')
      return reject(
        role === 'external' && cfg.senderMode === 'denylist' ? 'on_denylist' : 'not_on_allowlist',
      );
    if (outcome === 'committed') {
      diag.lastReceivedAt = new Date().toISOString();
      if (role === 'external') rateLimit.count(from);
    }
    if (role === 'owner') {
      const refs = [...email.references, ...(email.messageId ? [email.messageId] : [])].slice(-20);
      remember(key, {
        rfcMessageId: email.messageId ?? '',
        subject: email.subject,
        references: refs,
      });
    }
    cmdErr = undefined;
    const removed = supports(active, 'UIDPLUS')
      ? await active.messageDelete(String(uid), { uid: true })
      : await active.messageFlagsAdd(String(uid), ['\\Deleted', '\\Seen'], { uid: true });
    if (removed) {
      if (delRefused) error = undefined;
      delRefused = false;
    } else if (!active.usable) throw cmdErr ?? new Error('The IMAP connection closed.');
    else {
      delRefused = true;
      error = imapErr(cmdErr ?? `Refused to delete message UID ${uid}.`);
    }
    return 'done';
  }

  async function scan(
    active: ImapFlow,
    opened: ChannelSession,
    accept: (m: InboundMessage) => Promise<InboundAcceptResult>,
  ) {
    if (!active.mailbox) throw new Error(`The IMAP folder ${cfg.imapFolder} is not open.`);
    const uv = String(active.mailbox.uidValidity);
    if (cursor.uidValidity !== uv) {
      cursor = { mailboxKey, uidValidity: uv, lastUid: 0, deferred: [] };
      await saveState(opened);
    }
    const uids = new Map<number, number>();
    const q = { uid: true, size: true };
    if (cursor.deferred.length && Date.now() >= defAt) {
      const due = new Set(cursor.deferred.map(([u]) => u));
      const found = await active.fetchAll([...due].join(','), q, { uid: true });
      cursor.deferred = cursor.deferred.filter(([u]) => found.some((i) => i.uid === u));
      for (const i of found) if (due.has(i.uid)) uids.set(i.uid, i.size ?? 0);
      defAt = Date.now() + defDelay;
      defDelay = Math.min(60_000, defDelay * 2);
    }
    const cap = uids.size + 50;
    for await (const i of active.fetch(`${cursor.lastUid + 1}:*`, q, { uid: true })) {
      if (i.uid <= cursor.lastUid || uids.has(i.uid)) continue;
      uids.set(i.uid, i.size ?? 0);
      if (uids.size > cap) (uids.delete(Math.max(...uids.keys())), (dirty = true));
    }
    for (const [uid, size] of [...uids].sort((a, b) => a[0] - b[0])) {
      const res = await handle(active, uid, size, accept);
      if (res === 'stop') return ((dirty = true), false);
      const idx = cursor.deferred.findIndex(([u]) => u === uid);
      if (res !== 'defer') {
        if (idx >= 0) cursor.deferred.splice(idx, 1);
      } else if (idx < 0) {
        if (!cursor.deferred.length) defAt = Date.now() + defDelay;
        cursor.deferred.push([uid, Date.now()]);
        if (cursor.deferred.length > 50) (cursor.deferred.shift(), recordDrop('auth_failed'));
      } else if (Date.now() - cursor.deferred[idx]![1] > 3_600_000) {
        cursor.deferred.splice(idx, 1);
        recordDrop('auth_failed');
      }
      cursor.lastUid = Math.max(cursor.lastUid, uid);
      await saveState(opened);
    }
    if (!cursor.deferred.length) defDelay = 1000;
    return true;
  }

  return {
    get channels() {
      return snapshot();
    },
    onInput(next) {
      listener = next;
    },
    async poll(accept) {
      if (closed || Date.now() < retryAt) return;
      try {
        const opened = await openSession();
        const active = client ?? (await connect());
        if (!active || closed) return;
        const due =
          dirty ||
          !supports(active, 'IDLE') ||
          Date.now() - lastScanAt >= 30_000 ||
          (cursor.deferred.length > 0 && Date.now() >= defAt);
        if (!due) return;
        dirty = false;
        lastScanAt = Date.now();
        if (await scan(active, opened, accept)) failures = 0;
        else backoff();
      } catch (e) {
        if (closed) return;
        if (client) lost(client, e);
        else {
          available = false;
          error = imapErr(e);
          if (Date.now() >= retryAt) backoff();
        }
        throw new MessagingConnectionError(error ?? imapErr(e));
      }
    },
    receive,
    async post(input) {
      if (closed || input.channelId !== 'email' || input.accountId !== cfg.address)
        throw new Error('The email target is unavailable.');
      const recipient = normalizeEmailAddress(input.threadId);
      if (!recipient || !cfg.ownerEmails.includes(recipient))
        throw new Error('Email replies may only be sent to a configured owner address.');
      const opened = await openSession();
      const prior =
        threads.get(input.replyToMessageId ?? '') ?? threads.get(input.sourceMessageId ?? '');
      const subject = prior ? replySubject(prior.subject) : newThreadSubject(input.text);
      const refs = prior?.rfcMessageId
        ? [...new Set([...prior.references, prior.rfcMessageId])].slice(-20)
        : [];
      const id = `${randomUUID()}@${cfg.fromAddress.slice(cfg.fromAddress.indexOf('@') + 1)}`;
      sentIds.add(id);
      trim(sentIds, 2000);
      await saveState(opened);

      const limit = cfg.maxOutboundMb * 1024 * 1024;
      const bodyCost = (b: { text: string; html: string }) =>
        2 * (Buffer.byteLength(b.text) + Buffer.byteLength(b.html)) + 64 * 1024;
      const fileCost = (n: number) =>
        Math.ceil(n / 3) * 4 + Math.ceil((Math.ceil(n / 3) * 4) / 76) * 2;
      let bodies = renderEmailBodies(input.text);
      let used = bodyCost(bodies) + 16 * 1024;
      const attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
      const unsent: Array<{ name: string; reason?: string }> = [];
      const tooLarge = `Exceeds the ${cfg.maxOutboundMb} MB outbound email size limit.`;
      for (const file of input.attachments ?? []) {
        const content =
          used + fileCost(file.size) <= limit
            ? await file
                .read(lifetime.signal)
                .then((b) => Buffer.from(b))
                .catch(() => (lifetime.signal.throwIfAborted(), undefined))
            : undefined;
        const over = used + fileCost(content?.length ?? file.size) > limit;
        if (over || !content?.length) {
          const reason = over ? tooLarge : content ? 'Empty file.' : 'Unreadable file.';
          unsent.push({ name: file.name, reason });
          continue;
        }
        used += fileCost(content.length);
        attachments.push({ filename: file.name, content, contentType: file.mimeType });
      }
      const notice = unsent.length ? (await input.attachmentFailure?.(unsent))?.trim() : undefined;
      if (notice) bodies = renderEmailBodies(`${input.text}\n\n${notice}`);
      const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
      const total =
        bodyCost(bodies) + attachments.reduce((sum, a) => sum + fileCost(a.content.length), 0);
      if (total > limit)
        throw new Error(`Reply needs ${mb(total)} MB, above ${cfg.maxOutboundMb} MB limit.`);
      transporter ??= createSmtpTransport(cfg, undefined, 60_000);
      try {
        await transporter.sendMail({
          from: { name: cfg.fromName.replace(ctrl, ' '), address: cfg.fromAddress },
          to: recipient,
          ...(cfg.replyTo && { replyTo: cfg.replyTo }),
          subject,
          messageId: `<${id}>`,
          ...(prior?.rfcMessageId && {
            inReplyTo: `<${prior.rfcMessageId}>`,
            references: refs.map((r) => `<${r}>`).join(' '),
          }),
          headers: { 'X-Loop': 'nod' },
          ...bodies,
          ...(attachments.length && { attachments }),
        });
      } catch (e) {
        throw new Error(formatEmailError('SMTP', cfg.smtpHost, cfg.smtpPort, e, secrets));
      }
      const key = messageKey(id);
      remember(key, { rfcMessageId: id, subject, references: [...refs, id].slice(-20) });
      await saveState(opened).catch(noop);
      return { id: key, ids: [key] };
    },
    react,
    async close() {
      if (closed) return;
      closed = true;
      lifetime.abort();
      client?.close();
      transporter?.close();
      client = transporter = undefined;
      await (await session?.catch(() => undefined))?.close().catch(noop);
    },
  };
}
