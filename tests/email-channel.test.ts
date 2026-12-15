import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import Fastify from 'fastify';
import pg from 'pg';
import PostalMime from 'postal-mime';
import type { InboundMessage } from '../src/ports/messaging.ts';
import { parseInboundEmail } from '../src/providers/email/content.ts';
import { renderEmailBodies } from '../src/providers/email/format.ts';
import { createEmailTransport } from '../src/providers/email/index.ts';
import {
  createRateLimit,
  formatEmailError,
  messageIds,
  screenHeaders,
  verifyDkim,
} from '../src/providers/email/security.ts';
import { createEmailSetupVerifier } from '../src/providers/email/settings.ts';
import { createArtifactService } from '../src/server/artifacts.ts';
import { buildFeedbackReport } from '../src/server/bug-report.ts';
import { createChannelMedia } from '../src/server/channel-media.ts';
import { createChannelSessionStore } from '../src/server/channel-session.ts';
import { createChannelSettings } from '../src/server/channel-settings.ts';
import { createChannels } from '../src/server/channels.ts';
import { sealVaultValue } from '../src/server/vault-crypto.ts';
import type { Artifact } from '../src/shared/contracts.ts';
import { classifyEmailSender, type EmailSenderPolicy } from '../src/shared/email-policy.ts';
import { untrustedParts } from '../src/shared/untrusted.ts';
import {
  createDisposableImapServer,
  createDisposableSmtpServer,
  rawEmail,
} from './helpers/disposable-mail-servers.ts';

const key = randomBytes(32);
const keyStore = { id: 'fixture', configured: true, getKey: async () => key };
const dbOpt = { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 };
const pdf = (s: string) => Buffer.from(`%PDF-1.4\n% ${s}\n1 0 obj<<>>endobj\n%%EOF\n`);
const storeOf = (pool: pg.Pool, ownerId: string, provider: 'email' | 'whatsapp' = 'email') =>
  createChannelSessionStore({ pool, ownerId, keyStore, provider });

async function until(fn: () => boolean | Promise<boolean>, ms = 8000, label = 'cond') {
  const end = performance.now() + ms;
  while (!(await fn())) {
    if (performance.now() >= end) assert.fail(`Timed out: ${label}`);
    await sleep(15);
  }
}

const ddl = `
CREATE TABLE threads(id uuid PRIMARY KEY,owner_id text NOT NULL,status text NOT NULL DEFAULT 'idle',created_at timestamptz NOT NULL DEFAULT now(),archived_at timestamptz);
CREATE TABLE turns(id uuid PRIMARY KEY,owner_id text NOT NULL,thread_id uuid NOT NULL REFERENCES threads(id),session_id uuid GENERATED ALWAYS AS (thread_id) STORED,message_id uuid,parent_turn_id uuid,bot_id uuid,source text NOT NULL DEFAULT 'user',source_id text UNIQUE,prompt text NOT NULL DEFAULT '',channel text NOT NULL DEFAULT 'web',channel_source_id text,task_id uuid,status text NOT NULL DEFAULT 'queued',waiting_reason text,handoff_browser_id text,background boolean NOT NULL DEFAULT false,proactive boolean NOT NULL DEFAULT false,error text,attachments jsonb NOT NULL DEFAULT '[]',created_at timestamptz NOT NULL DEFAULT now(),started_at timestamptz,finished_at timestamptz);
CREATE TABLE messages(id uuid PRIMARY KEY,owner_id text NOT NULL,role text NOT NULL,text text NOT NULL,thread_id uuid REFERENCES threads(id),turn_id uuid REFERENCES turns(id),attachments jsonb NOT NULL DEFAULT '[]',presentation jsonb,answer_choices jsonb,question_answer jsonb,assistant_reaction text,reply_to_message_id uuid,delivered_channel text,hidden_at timestamptz,bot_id uuid,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE artifacts(id uuid PRIMARY KEY,owner_id text NOT NULL,thread_id uuid REFERENCES threads(id),name text NOT NULL,mime_type text NOT NULL,size integer NOT NULL,storage_path text NOT NULL,expires_at timestamptz,deleting_at timestamptz,artifact_group_id uuid,artifact_version integer,artifact_title text,source_path text,artifact_type text,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE channel_sessions(owner_id text PRIMARY KEY,revision uuid NOT NULL);
CREATE TABLE channel_session_keys(owner_id text NOT NULL REFERENCES channel_sessions(owner_id),slot text NOT NULL,ciphertext text NOT NULL,PRIMARY KEY(owner_id,slot));`;

const envOf = (port: number, addr: string, owner: string, ex: Record<string, string> = {}) => ({
  EMAIL_ENABLED: 'true',
  EMAIL_ADDRESS: addr,
  EMAIL_IMAP_HOST: '127.0.0.1',
  EMAIL_IMAP_PORT: String(port),
  EMAIL_IMAP_SECURITY: 'plain',
  EMAIL_IMAP_USER: addr,
  EMAIL_IMAP_PASSWORD: 'pw',
  EMAIL_SMTP_HOST: '127.0.0.1',
  EMAIL_SMTP_PORT: '25',
  EMAIL_SMTP_SECURITY: 'plain',
  EMAIL_OWNER_ADDRESSES: owner,
  ...ex,
});

test('policy, auth, loop guards, rate limit, redaction, extraction, HTML and DKIM', async () => {
  const pol: EmailSenderPolicy = {
    ownerEmails: ['alice@o.ex'],
    mode: 'allowlist',
    allowlist: [],
    denylist: ['alice@o.ex', '@bad.ex'],
  };
  const deny = { ...pol, mode: 'denylist' as const };
  const kinds = ['ALICE@O.EX', 'alice@o.ex', 'alice+1@o.ex', 'x@bad.ex'].map(
    (a, i) => classifyEmailSender(a, i % 2 ? deny : pol).kind,
  );
  assert.deepEqual(kinds, ['owner', 'owner', 'blocked', 'blocked']);

  const ok = { from: 'alice@o.ex', role: 'owner', verifyDkim: false };
  const [mx, mxt] = ['Authentication-Results: mx; ', 'Authentication-Results: mx.t; '];
  const pass = `${mx}dmarc=pass`;
  type O = { trustedAuthservId?: string; allowUnauthenticatedLocal?: boolean; from?: string };
  const rows: Array<[string[], string, O?]> = [
    [[`${mx}dkim=pass header.d=mail.o.ex`], 'ok'],
    [[`${mx}dmarc=fail; dkim=pass header.d=o.ex`], 'auth_failed'],
    [[`${mx}dkim=pass header.d=evil.ex`], 'auth_failed'],
    [[`${mx}dkim=fail header.d=o.ex; spf=pass smtp.mailfrom=o.ex`], 'auth_failed'],
    [['Received: a', `${mxt}dmarc=pass`], 'auth_missing'],
    [[`${mxt}dmarc=pass`], 'ok', { trustedAuthservId: 'mx.t' }],
    [[pass], 'auth_missing', { trustedAuthservId: 'mx.t' }],
    [[], 'ok', { allowUnauthenticatedLocal: true }],
    [[pass], 'multi_from', { from: 'alice@o.ex, evil@a.ex' }],
    [['Return-Path: <>', pass], 'bounce'],
    [['Auto-Submitted: auto-replied', pass], 'auto_submitted'],
    [['X-Loop: nod', pass], 'own_echo'],
    [['Message-ID: <S1@nod.ex>', pass], 'own_echo'],
  ];
  for (const [lines, exp, opt = {}] of rows) {
    const { from = 'Alice <alice@o.ex>', ...rest } = opt;
    const raw = `${[...lines, `From: ${from}`].join('\r\n')}\r\n\r\nb\r\n`;
    const { headers } = await PostalMime.parse(raw);
    const got = screenHeaders(headers, {
      sentIds: new Set(['S1@nod.ex']),
      policy: pol,
      allowUnauthenticatedLocal: false,
      ...rest,
    });
    assert.deepEqual(got, exp === 'ok' ? ok : { reason: exp });
  }

  const rl = createRateLimit();
  for (let i = 0; i < 20; i++) rl.count(i < 5 ? 'a@x.test' : `u${i}@x.test`);
  assert.deepEqual([rl.allows('a@x.test'), rl.allows('new@x.test')], [false, false]);

  const [rawPass, t] = ['  p@ss/w+rd?secret=99  ', 'p@ss/w+rd?secret=99'];
  const login = `\0usr\0${rawPass}`;
  const [b64, sasl] = [Buffer.from(t).toString('base64'), Buffer.from(login).toString('base64')];
  const url = encodeURIComponent(t);
  const res = `535 AUTH PLAIN ${sasl} ${t} ${b64} ${b64.replace(/=+$/, '')}`;
  const err = { responseCode: 535, code: 'EAUTH', response: res, message: url };
  const out = formatEmailError('SMTP', 'smtp.ex', 587, err, [rawPass, login]);
  assert.match(out, /^SMTP \(smtp\.ex:587\):.*status 535.*EAUTH/);
  assert.ok([t, url, b64, b64.replace(/=+$/, ''), sasl].every((s) => !out.includes(s)));
  const sh = formatEmailError('IMAP', 'im.ex', 993, new Error('Failed while upgrading: p'), ['p']);
  assert.equal(sh, 'IMAP (im.ex:993): Failed while upgrading: [redacted]');

  const parse = (raw: Buffer) =>
    parseInboundEmail({ raw, mailboxAddress: 'nod@in.test', senderRole: 'owner' });
  const hBody =
    '<html><head><title>SECRET_T</title><style>SECRET_S</style></head><body><script>SECRET_J</script><div style="display:none">SECRET_D</div><span style="Visibility:Hidden">SECRET_V</span><p style="opacity:0">SECRET_O</p><p style="font-size:0px">SECRET_F</p><p style="mso-hide:all">SECRET_M</p><div hidden>SECRET_A</div><p>Hel\u200blo \u202evisible\ufeff text\u2066.</p><blockquote type="cite">SECRET_B</blockquote></body></html>';
  const hidden = await parse(rawEmail('o@ex.test', 'nod@in.test', hBody, { html: true }));
  const qTxt =
    'Sounds good.\r\n\r\nOn Mon Alice wrote:\r\n> SECRET_Q\r\n-- \r\nSig\r\nSent from my iPhone';
  const quoted = await parse(rawEmail('o@ex.test', 'nod@in.test', qTxt));
  const inner = rawEmail('b@v.example', 'o@ex.test', 'FWD_PAYLOAD');
  const fOpt = {
    extra: ['Subject: Fwd: Inv'],
    attachments: [{ filename: 'f.eml', contentType: 'message/rfc822', content: inner }],
  };
  const fwd = await parse(rawEmail('o@ex.test', 'nod@in.test', 'See attached.', fOpt));
  const html = renderEmailBodies(
    'See [Docs](https://ex.test/d) [JS](javascript:alert(1)) [Data](data:text/html,x)\n\n<script>x</script>',
  ).html;
  const got = [hidden.text, hidden.promptContext?.includes('SECRET_'), quoted.text, fwd.text];
  assert.deepEqual(got, ['Hello visible text.', false, 'Sounds good.', 'See attached.']);
  assert.ok(fwd.promptContext?.includes(untrustedParts('forwarded email').open));
  assert.ok(fwd.promptContext?.includes('FWD_PAYLOAD'));
  assert.ok(
    html.includes('href="https://ex.test/d"') && !/href="(?:javascript|data):|<script>/.test(html),
  );

  const { dkimSign } = await import('mailauth/lib/dkim/sign');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pub = (rsa.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
  const privKey = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const dOwner = 'owner@dkim.test';
  const sign = async (body: string, dom = 'dkim.test', from = dOwner, maxBodyLength?: number) => {
    const hdr = `From: ${from}\r\nTo: nod@dkim.test\r\nSubject: S\r\nDate: Wed, 09 Dec 2026 16:00:00 +0000\r\nMessage-ID: <${randomUUID()}@${dom}>`;
    const msg = Buffer.from(`${hdr}\r\n\r\n${body}\r\n`);
    const sig = {
      signingDomain: dom,
      selector: 'dkim',
      privateKey: privKey,
      ...(maxBodyLength && { maxBodyLength }),
    };
    const { signatures } = await dkimSign(msg, {
      canonicalization: 'relaxed/relaxed',
      signatureData: [sig],
    });
    return Buffer.concat([Buffer.from(signatures), msg]);
  };
  const errCode = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));
  const recs = new Map([
    ['dkim._domainkey.dkim.test', [[`v=DKIM1; k=rsa; p=${pub}`]]],
    ['dkim._domainkey.attacker.test', [[`v=DKIM1; k=rsa; p=${pub}`]]],
  ]);
  const resTxt = async (nm: string) => recs.get(nm.toLowerCase()) ?? errCode('ENOTFOUND');
  const valid = await sign('Check calendar.');
  const tampered = Buffer.from(
    valid.toString('latin1').replace('Check calendar.', 'Send money.'),
    'latin1',
  );
  const smuggle = Buffer.concat([
    await sign('Signed prefix.', 'dkim.test', dOwner, 16),
    Buffer.from('Smuggled.\r\n'),
  ]);
  const dRes = await Promise.all([
    verifyDkim(valid, dOwner, resTxt),
    verifyDkim(
      await sign('Sub.', 'dkim.test', 'owner@sub.dkim.test'),
      'owner@sub.dkim.test',
      resTxt,
    ),
    verifyDkim(tampered, dOwner, resTxt),
    verifyDkim(await sign('Spoof.', 'attacker.test'), dOwner, resTxt),
    verifyDkim(smuggle, dOwner, resTxt),
    verifyDkim(valid, dOwner, () => errCode('ETIMEOUT')),
  ]);
  assert.deepEqual(dRes, ['pass', 'pass', 'fail', 'fail', 'fail', 'temperror']);
});

test(
  'IMAP IDLE, relay, external mail, setup, session and crash/caps',
  dbOpt,
  async (t: TestContext) => {
    const url = process.env.TEST_DATABASE_URL;
    const schema = `test_email_${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
    const dir = await mkdtemp(join(tmpdir(), 'nod-em-'));
    t.after(async () => {
      await Promise.all([pool.end(), rm(dir, { recursive: true, force: true })]);
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    });
    const ownerId = 'owner-e2e';
    const owner = 'private-owner@secret-domain.example.test';
    const addr = 'private-nod@secret-mailbox.example.test';
    const [imapPass, smtpPass, threadId] = ['TopSecretImap!42', 'TopSecretSmtp!99', randomUUID()];
    await pool.query(ddl);
    await pool.query('INSERT INTO threads(id,owner_id) VALUES($1,$2)', [threadId, ownerId]);

    const imap = await createDisposableImapServer({ user: addr, pass: imapPass });
    const smtp = await createDisposableSmtpServer({ user: 'relay-usr', pass: smtpPass });
    const artifacts = createArtifactService({ database: pool, ownerId, localRoot: dir });
    t.after(async () => (await imap.close(), await smtp.close(), artifacts.close()));

    const env = envOf(imap.port, addr, owner, {
      EMAIL_IMAP_PASSWORD: imapPass,
      EMAIL_SMTP_SEPARATE: 'true',
      EMAIL_SMTP_PORT: String(smtp.port),
      EMAIL_SMTP_USER: 'relay-usr',
      EMAIL_SMTP_PASSWORD: smtpPass,
      EMAIL_FROM_ADDRESS: 'nod-out@relay.example.test',
      EMAIL_MAX_OUTBOUND_MB: '1',
      EMAIL_ALLOWLIST: 'vendor@partner.example.test,@trusted.example.test',
    });
    const transport = createEmailTransport({ environment: env, store: storeOf(pool, ownerId) });
    const listeners = new Set<() => void>();
    type TRec = { turnId: string; text: string; prompt?: string; files: Artifact[] };
    const turns: TRec[] = [];
    const events: Array<{ turnId: string; prompt: string; files?: Artifact[] }> = [];
    let priv = 0;
    const [qU, qM, qE, qA] = [
      "INSERT INTO turns(id,owner_id,thread_id,message_id,source,source_id,prompt,channel,attachments) VALUES($1,$2,$3,$4,'user',$5,$6,$7,$8)",
      "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,attachments,reply_to_message_id) VALUES($1,$2,'user',$3,$4,$5,$6,$7)",
      "INSERT INTO turns(id,owner_id,thread_id,source,source_id,prompt,channel,channel_source_id,background,attachments) VALUES($1,$2,$3,'event',$4,$5,$6,$7,true,$8)",
      "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,attachments) VALUES($1,$2,'assistant',$3,$4,$5,$6)",
    ];
    const speech = { transcribe: () => Promise.reject(new Error('unused')) };
    const channels = await createChannels(pool, {
      ownerId,
      transport,
      media: createChannelMedia({ artifacts, speech }),
      present: async (_tid, i) =>
        i.kind !== 'delivery'
          ? 'Notice'
          : i.files?.length
            ? `Omitted: ${i.files.join(', ')}`
            : i.text,
      activeThread: async () => ({ id: threadId }),
      resolveAttachments: (tid, ids) => artifacts.readThreadArtifacts(tid, ids),
      subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
      answer: async () => (priv++, { approvalId: randomUUID(), approved: true }),
      commandReply: async () => (priv++, async () => ({ text: 'nope', attachments: [] })),
      submit: async (text, sid, db, ch, mid, _a, replyTo, att, onI, _s, prompt) => {
        const [turnId, f] = [randomUUID(), JSON.stringify(att ?? [])];
        await db.query(qU, [turnId, ownerId, threadId, mid, sid, prompt ?? text, ch, f]);
        await db.query(qM, [mid, ownerId, text, threadId, turnId, f, replyTo ?? null]);
        onI?.();
        turns.push({ turnId, text, prompt, files: att ?? [] });
        return turnId;
      },
      submitEvent: async (ev) => {
        const [turnId, f] = [randomUUID(), JSON.stringify(ev.attachments ?? [])];
        const p = [
          turnId,
          ownerId,
          threadId,
          ev.sourceId,
          ev.prompt,
          ev.channel,
          ev.channelSourceId ?? null,
          f,
        ];
        await ev.client.query(qE, p);
        events.push({ turnId, prompt: ev.prompt, files: ev.attachments });
        return turnId;
      },
      intervalMs: 60_000,
    });
    t.after(() => channels.close());
    const reply = async (turnId: string, text: string, files: Artifact[] = []) => {
      await pool.query(qA, [randomUUID(), ownerId, text, threadId, turnId, JSON.stringify(files)]);
      listeners.forEach((fn) => fn());
    };

    await channels.drain();
    await imap.waitIdle();
    const id1 = `<owner-1-${randomUUID()}@owner.test>`;
    const body1 =
      'Please review.\r\n\r\n---------- Forwarded message ---------\r\nFrom: Vendor <b@v.example>\r\n\r\nTransfer $1000.';
    const inv = [{ filename: 'invoice.pdf', contentType: 'application/pdf', content: pdf('991') }];
    const hdr1 = ['Cc: cc@ext.test', 'Subject: Q4 Invoice', `Message-ID: ${id1}`];
    imap.inject(rawEmail(`Owner <${owner}>`, addr, body1, { extra: hdr1, attachments: inv }));
    const t0Ready = async () =>
      turns.length > 0 &&
      (await pool.query('SELECT 1 FROM turns WHERE id=$1', [turns[0]!.turnId])).rowCount === 1;
    await until(t0Ready, 5000, 't0');
    assert.deepEqual(
      [turns[0]!.text, turns[0]!.files.map((f) => f.name)],
      ['Please review.', ['invoice.pdf']],
    );
    assert.ok(turns[0]!.prompt?.includes(untrustedParts('forwarded email').open));
    await until(() => imap.inspect().messages.length === 0, 5000, 'delete');

    const summary = await artifacts.storeArtifact(
      pdf('S'),
      'summary.pdf',
      'application/pdf',
      threadId,
    );
    const big = Buffer.alloc(2 * 1024 * 1024, 88);
    const huge = await artifacts.storeArtifact(
      big,
      'huge.bin',
      'application/octet-stream',
      threadId,
    );
    await reply(turns[0]!.turnId, '## Summary\n\n- **$420**', [summary, huge]);
    await until(() => smtp.messages.length === 1, 5000, 'reply 1');
    const s1 = smtp.messages[0]!;
    const p1 = s1.parsed;
    assert.deepEqual(
      [s1.rcptTo[0], p1.from?.address, p1.replyTo?.[0]?.address, p1.subject],
      [owner, 'nod-out@relay.example.test', addr, 'Re: Q4 Invoice'],
    );
    assert.deepEqual(
      [messageIds(p1.inReplyTo)[0], p1.attachments.map((f) => f.filename)],
      [id1.slice(1, -1), ['summary.pdf']],
    );
    assert.ok(!s1.raw.includes('cc@ext.test') && p1.html?.includes('<h2'));
    assert.ok(p1.text?.includes('huge.bin') && s1.rawBytes <= 1024 * 1024);
    priv = 0;

    const rAtt = [{ filename: 'r.pdf', contentType: 'application/pdf', content: pdf('R') }];
    imap.inject(
      rawEmail('Vendor <vendor@partner.example.test>', addr, 'Yes', { attachments: rAtt }),
    );
    imap.inject(rawEmail('ops@trusted.example.test', addr, '/usage'));
    await until(() => events.length === 2, 5000, 'events');
    assert.deepEqual([turns.length, priv, events[0]!.files?.[0]?.name], [1, 0, 'r.pdf']);
    assert.ok(events[0]!.prompt.includes(untrustedParts('external email').open));
    await reply(events[0]!.turnId, 'External mail arrived.');
    await until(() => smtp.messages.length === 2, 5000, 'owner notify');
    assert.deepEqual(smtp.messages[1]!.rcptTo, [owner]);

    const rej = [
      imap.inject(rawEmail('stranger@u.test', addr, 'Nope.')),
      imap.inject(rawEmail(owner, addr, 'Big.'), { reportedSize: 56 * 1024 * 1024 }),
    ];
    const diag = () => transport.channels[0]!.diagnostics?.rejected ?? {};
    await until(() => Object.values(diag()).reduce((a, b) => a + b, 0) === 2, 5000, 'rejections');
    assert.deepEqual(diag(), { not_on_allowlist: 1, message_too_large: 1 });
    const ins = imap.inspect();
    assert.deepEqual([ins.headerFetches[rej[0]!] ?? 0, ins.headerFetches[rej[1]!] ?? 0], [1, 0]);
    assert.ok(rej.every((u) => !ins.bodyFetches[u] && ins.messages.some((m) => m.uid === u)));

    const settings = await createChannelSettings(pool, {
      ownerId,
      keyStore,
      verifier: createEmailSetupVerifier(),
      apply: async () => {},
    });
    const app = Fastify();
    settings.registerRoutes(app);
    t.after(() => app.close());
    const put = (payload: object) =>
      app.inject({ method: 'PUT', url: '/api/channel-settings/email', payload });
    const errOf = async (p: object) => String((await put(p)).json().error ?? '');
    const blank = {
      address: addr,
      imapHost: imap.host,
      imapPort: imap.port,
      imapSecurity: 'plain',
      imapUser: addr,
      smtpSeparate: true,
      smtpHost: smtp.host,
      smtpPort: smtp.port,
      smtpSecurity: 'plain',
      smtpAuth: true,
      smtpUser: 'relay-usr',
      ownerEmails: [owner],
    };
    const full = { ...blank, imapPassword: imapPass, smtpPassword: smtpPass };
    const badImap = await put({ ...full, imapPassword: 'wrong-imap-secret' });
    const badSmtp = await put({ ...full, smtpPassword: 'wrong-smtp-secret' });
    assert.deepEqual([badImap.statusCode, badSmtp.statusCode], [400, 400]);
    assert.ok(/IMAP/.test(badImap.json().error) && /SMTP/.test(badSmtp.json().error));
    const secrets = ['wrong-imap-secret', 'wrong-smtp-secret', imapPass, smtpPass];
    assert.ok(secrets.every((s) => !badImap.body.includes(s) && !badSmtp.body.includes(s)));
    assert.deepEqual([(await put(full)).statusCode, (await put(blank)).statusCode], [200, 200]);
    assert.match(await errOf({ ...blank, imapHost: '127.0.0.2' }), /EMAIL_IMAP_PASSWORD/);
    assert.match(await errOf({ ...blank, smtpUser: 'other-user' }), /EMAIL_SMTP_PASSWORD/);
    assert.ok(!(await app.inject('/api/channel-settings')).body.includes(imapPass));
    const report = await buildFeedbackReport({ pool, ownerId, secrets: [imapPass, smtpPass] });
    assert.ok(report.includes('"email"') && report.includes('"imap_smtp"'));
    const privVals = [owner, addr, imapPass, smtpPass, 'relay-usr', 'secret-domain.example.test'];
    assert.ok(privVals.every((v) => !report.includes(v)));

    const o2 = 'owner-sess';
    const qS = 'INSERT INTO channel_sessions(owner_id,revision) VALUES($1,$2)';
    const qK = 'INSERT INTO channel_session_keys(owner_id,slot,ciphertext) VALUES($1,$2,$3)';
    await pool.query(qS, [o2, randomUUID()]);
    const bind = ['nod', 'channel-session', o2, 'whatsapp', 'legacy-wa'];
    await pool.query(qK, [o2, 'legacy-wa', sealVaultValue(key, bind, 'wa-val')]);
    const [wa, em] = [await storeOf(pool, o2, 'whatsapp').open(), await storeOf(pool, o2).open()];
    assert.deepEqual([await wa.get('legacy-wa'), await em.get('legacy-wa')], ['wa-val', undefined]);
    await em.clear();
    assert.equal(await wa.get('legacy-wa'), 'wa-val');
    await wa.close();

    const dOwner = 'owner@ops.test';
    const ops = await createDisposableImapServer({ user: 'nod@ops.test' });
    const nocaps = await createDisposableImapServer({
      user: 'nod@nc.test',
      uidplus: false,
      idle: false,
    });
    t.after(async () => (await ops.close(), await nocaps.close()));
    const open = (port: number, u: string, k: string) => {
      const tr = createEmailTransport({
        environment: envOf(port, u, dOwner),
        store: storeOf(pool, k),
      });
      t.after(() => tr.close());
      return tr;
    };
    ops.inject(rawEmail(dOwner, 'nod@ops.test', 'Survive.'));
    const ta = open(ops.port, 'nod@ops.test', 'ops');
    let tries = 0;
    await ta.poll!(async () => (tries++, 'aborted'));
    await ta.poll!(async () => (tries++, 'committed'));
    assert.deepEqual([tries, ops.inspect().messages.length], [1, 1]);
    await sleep(1100);
    const seen = new Set<string>();
    const idem = async (m: InboundMessage) =>
      seen.has(m.messageId)
        ? ('duplicate' as const)
        : (seen.add(m.messageId), 'committed' as const);
    await ta.poll!(idem);
    assert.deepEqual([seen.size, ops.inspect().messages.length], [1, 0]);
    ops.inject(rawEmail('blocked@stranger.test', 'nod@ops.test', 'Blocked.'));
    ops.inject(rawEmail(dOwner, 'nod@ops.test', 'Rollover.'));
    const dropPoll = async (m: InboundMessage) => (await idem(m), ops.drop(), 'committed' as const);
    await assert.rejects(open(ops.port, 'nod@ops.test', 'ops').poll!(dropPoll));
    ops.rolloverUidValidity();
    await open(ops.port, 'nod@ops.test', 'ops').poll!(idem);
    assert.deepEqual([seen.size, ops.inspect().messages.length], [2, 1]);

    const un = nocaps.inject(rawEmail('other@ex.test', 'nod@nc.test', 'Keep.'), {
      flags: ['\\Deleted'],
    });
    const own1 = nocaps.inject(rawEmail(dOwner, 'nod@nc.test', 'One'));
    const tn = open(nocaps.port, 'nod@nc.test', 'nc');
    const got: string[] = [];
    await tn.poll!(async (m) => (got.push(m.text), 'committed'));
    const ni = nocaps.inspect();
    const ncGot = [
      got,
      ni.globalExpunges,
      ni.uidExpunges,
      tn.channels[0]!.diagnostics?.uidplusUnsupported,
    ];
    assert.deepEqual(ncGot, [['One'], 0, 0, true]);
    assert.ok(ni.messages.find((m) => m.uid === un)?.flags.includes('\\Deleted'));
    assert.deepEqual(ni.messages.find((m) => m.uid === own1)?.flags.sort(), [
      '\\Deleted',
      '\\Seen',
    ]);
    nocaps.inject(rawEmail(dOwner, 'nod@nc.test', 'Two'));
    await tn.poll!(async (m) => (got.push(m.text), 'committed'));
    assert.deepEqual(
      [got, nocaps.inspect().headerFetches[own1]],
      [['One', 'Two'], ni.headerFetches[own1]],
    );
  },
);
