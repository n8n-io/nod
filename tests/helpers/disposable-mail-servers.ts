import { randomUUID } from 'node:crypto';
import net from 'node:net';
import PostalMime, { type Email } from 'postal-mime';

type Msg = { uid: number; raw: Buffer; flags: Set<string>; sz?: number };
type Sess = { s: net.Socket; auth: boolean; sel: boolean; n: number; idle?: string; a?: string };

const inSet = (spec: string, max: number, v: number) =>
  spec.split(',').some((p) => {
    const [a, b = a] = p.split(':').map((x) => (x === '*' ? max : +x));
    return v >= Math.min(a!, b!) && v <= Math.max(a!, b!);
  });

async function listen(onConn: (s: net.Socket, onLine: (fn: (b: Buffer) => void) => void) => void) {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on('error', () => {});
    s.on('close', () => sockets.delete(s));
    onConn(s, (fn) => {
      let buf = Buffer.alloc(0);
      s.on('data', (c: Buffer) => {
        buf = Buffer.concat([buf, c]);
        for (let i = buf.indexOf(10); i >= 0; i = buf.indexOf(10)) {
          fn(buf.subarray(0, i + 1));
          buf = buf.subarray(i + 1);
        }
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    host: '127.0.0.1',
    port: (server.address() as net.AddressInfo).port,
    sockets,
    close: async () => (
      sockets.forEach((s) => s.destroy()),
      await new Promise<void>((r) => server.close(() => r()))
    ),
  };
}

export async function createDisposableImapServer(opts: {
  user: string;
  pass?: string;
  uidplus?: boolean;
  idle?: boolean;
}) {
  const { user, pass = 'pw', uidplus = true, idle = true } = opts;
  const caps = ['IMAP4rev1', idle && 'IDLE', uidplus && 'UIDPLUS', 'AUTH=PLAIN']
    .filter(Boolean)
    .join(' ');
  const box = { uv: 1, next: 1, msgs: [] as Msg[] };
  const headerFetches: Record<number, number> = {};
  const bodyFetches: Record<number, number> = {};
  let [uidExpunges, globalExpunges] = [0, 0];
  const sessions = new Set<Sess>();
  const waiters = new Set<() => void>();
  const wr = (c: Sess, d: string | Buffer) => c.s.writable && c.s.write(d);
  const bump = (c: Sess) => {
    if (c.n !== box.msgs.length) wr(c, `* ${(c.n = box.msgs.length)} EXISTS\r\n`);
  };
  const expunge = (c: Sess, pred: (m: Msg) => boolean) => {
    for (let i = box.msgs.length - 1; i >= 0; i--) {
      if (!box.msgs[i]!.flags.has('\\Deleted') || !pred(box.msgs[i]!)) continue;
      box.msgs.splice(i, 1);
      c.n--;
      wr(c, `* ${i + 1} EXPUNGE\r\n`);
    }
  };

  function handle(c: Sess, line: string) {
    if (c.idle) return (wr(c, `${c.idle} OK IDLE\r\n`), (c.idle = undefined));
    if (c.a) {
      const [, u, p = ''] = Buffer.from(line, 'base64').toString().split('\0');
      c.auth = u === user && p === pass;
      const r = c.auth ? `OK [CAPABILITY ${caps}] ok` : `NO [AUTHENTICATIONFAILED] Rejected ${p}`;
      return (wr(c, `${c.a} ${r}\r\n`), (c.a = undefined));
    }
    const [, tag = '', uid, verb = '', rest = ''] = /^(\S+) (UID )?(\S+) ?(.*)$/i.exec(line) ?? [];
    if (!tag) return;
    const cmd = verb.toUpperCase();
    const ok = (t = `${cmd} ok`) => wr(c, `${tag} OK ${t}\r\n`);
    if (cmd === 'AUTHENTICATE') return ((c.a = tag), wr(c, '+ \r\n'));
    if (cmd === 'LOGOUT') return (wr(c, '* BYE\r\n'), ok(), c.s.end());
    if (cmd === 'NOOP') return ok();
    if (!c.auth) return wr(c, `${tag} NO\r\n`);
    if (cmd === 'LIST') {
      const root = /""$/.test(rest.trim());
      return (wr(c, root ? '* LIST (\\Noselect) "/" ""\r\n' : '* LIST () "/" "INBOX"\r\n'), ok());
    }
    if (cmd === 'SELECT') {
      c.sel = true;
      c.n = box.msgs.length;
      const a = '* FLAGS (\\Deleted \\Seen)\r\n* OK [PERMANENTFLAGS (\\Deleted \\Seen \\*)] ok\r\n';
      const b = `* ${c.n} EXISTS\r\n* OK [UIDVALIDITY ${box.uv}] ok\r\n* OK [UIDNEXT ${box.next}] ok\r\n`;
      return (wr(c, a + b), ok('[READ-WRITE] SELECT'));
    }
    if (cmd === 'IDLE' && idle) {
      c.idle = tag;
      wr(c, '+ idling\r\n');
      bump(c);
      return void waiters.forEach((w) => w());
    }
    if (cmd === 'EXPUNGE' && !uid) return (globalExpunges++, expunge(c, () => true), ok());
    if (!uid) return wr(c, `${tag} BAD\r\n`);
    const [set = '', ...items] = rest.split(' ');
    const max = box.msgs.at(-1)?.uid ?? 0;
    if (cmd === 'FETCH') {
      const w = items.join(' ').toUpperCase();
      const body = /BODY\.PEEK\[\]<(\d+)\.(\d+)>/.exec(w);
      box.msgs.forEach((m, i) => {
        if (!inSet(set, max, m.uid)) return;
        const p: Array<string | Buffer> = [`* ${i + 1} FETCH (UID ${m.uid}`];
        if (w.includes('RFC822.SIZE')) p.push(` RFC822.SIZE ${m.sz ?? m.raw.length}`);
        if (w.includes('BODY.PEEK[HEADER]')) {
          headerFetches[m.uid] = (headerFetches[m.uid] ?? 0) + 1;
          const end = m.raw.indexOf('\r\n\r\n');
          const hdr = end < 0 ? m.raw : m.raw.subarray(0, end + 4);
          p.push(` BODY[HEADER] {${hdr.length}}\r\n`, hdr);
        }
        if (body) {
          bodyFetches[m.uid] = (bodyFetches[m.uid] ?? 0) + 1;
          const sl = m.raw.subarray(+body[1]!, +body[1]! + +body[2]!);
          p.push(` BODY[]<${body[1]}> {${sl.length}}\r\n`, sl);
        }
        wr(c, Buffer.concat([...p, ')\r\n'].map((x) => Buffer.from(x))));
      });
      return ok();
    }
    if (cmd === 'STORE') {
      const fl = /\(([^)]*)\)/.exec(items.join(' '))?.[1]?.split(' ').filter(Boolean) ?? [];
      box.msgs.forEach((m) => inSet(set, max, m.uid) && fl.forEach((f) => m.flags.add(f)));
      return ok();
    }
    if (cmd === 'EXPUNGE' && uidplus)
      return (uidExpunges++, expunge(c, (x) => inSet(set, max, x.uid)), ok());
    wr(c, `${tag} BAD\r\n`);
  }

  const { sockets, ...srv } = await listen((s, onLine) => {
    const c: Sess = { s, auth: false, sel: false, n: 0 };
    sessions.add(c);
    s.on('close', () => sessions.delete(c));
    onLine((line) => handle(c, line.toString('latin1').trim()));
    wr(c, `* OK [CAPABILITY ${caps}] Ready\r\n`);
  });
  const idling = () => [...sessions].some((c) => c.sel && c.idle);
  return {
    ...srv,
    inject(raw: Buffer, opt: { flags?: string[]; reportedSize?: number } = {}) {
      const uid = box.next++;
      box.msgs.push({ uid, raw, flags: new Set(opt.flags), sz: opt.reportedSize });
      sessions.forEach((c) => c.sel && c.idle && bump(c));
      return uid;
    },
    rolloverUidValidity() {
      box.uv++;
      box.msgs.forEach((m, i) => (m.uid = i + 1));
      box.next = box.msgs.length + 1;
    },
    drop: () => void sockets.forEach((s) => s.destroy()),
    waitIdle: () =>
      idling()
        ? Promise.resolve()
        : new Promise<void>((r) => waiters.add(() => idling() && (waiters.clear(), r()))),
    inspect: () => ({
      uidExpunges,
      globalExpunges,
      headerFetches,
      bodyFetches,
      messages: box.msgs.map(({ uid, raw, flags }) => ({ uid, raw, flags: [...flags] })),
    }),
  };
}

export async function createDisposableSmtpServer(opts: { user: string; pass: string }) {
  const messages: Array<{ rcptTo: string[]; raw: string; rawBytes: number; parsed: Email }> = [];
  const { sockets: _s, ...srv } = await listen((s, onLine) => {
    let [auth, rcptTo, data] = [false, [] as string[], null as Buffer[] | null];
    let q = Promise.resolve();
    const say = (t: string) => void (s.writable && s.write(`${t}\r\n`));
    const step = async (bytes: Buffer) => {
      const line = bytes.toString('latin1').replace(/\r?\n$/, '');
      if (data) {
        if (line !== '.') return void data.push(line.startsWith('.') ? bytes.subarray(1) : bytes);
        const raw = Buffer.concat(data);
        data = null;
        const parsed = await PostalMime.parse(raw);
        messages.push({ rcptTo, raw: raw.toString(), rawBytes: raw.length, parsed });
        return say('250 OK');
      }
      const u = line.toUpperCase();
      if (u.startsWith('EHLO')) return say('250-smtp.test\r\n250 AUTH PLAIN');
      if (u.startsWith('AUTH PLAIN ')) {
        const [, usr, pwd = ''] = Buffer.from(line.slice(11).trim(), 'base64')
          .toString()
          .split('\0');
        auth = usr === opts.user && pwd === opts.pass;
        return say(auth ? '235 OK' : `535 5.7.8 Rejected ${pwd}`);
      }
      if (u.startsWith('MAIL FROM:')) return ((rcptTo = []), say(auth ? '250 OK' : '530 Auth'));
      if (u.startsWith('RCPT TO:'))
        return (rcptTo.push(/<([^>]*)>/.exec(line)?.[1]?.toLowerCase() ?? ''), say('250 OK'));
      if (u === 'DATA') return ((data = []), say('354 End'));
      if (u === 'QUIT') return (say('221 Bye'), void s.end());
      say('502 Bad');
    };
    onLine((line) => void (q = q.then(() => step(line)).catch(() => {})));
    say('220 smtp.test Ready');
  });
  return { ...srv, messages };
}

export function rawEmail(
  from: string,
  to: string,
  text: string,
  opt: {
    extra?: string[];
    html?: boolean;
    attachments?: Array<{ filename: string; contentType: string; content: Buffer }>;
  } = {},
): Buffer {
  const dom = /@([^>\s,]+)/.exec(from)?.[1] ?? 'example.test';
  const hdrs = [
    `Authentication-Results: mx.inbox.example.test; dmarc=pass header.from=${dom}`,
    `From: ${from}`,
    `To: ${to}`,
    `Date: ${new Date().toUTCString()}`,
    ...(opt.extra ?? ['Subject: Test', `Message-ID: <${randomUUID()}@sender.test>`]),
    'MIME-Version: 1.0',
  ];
  const body = `Content-Type: text/${opt.html ? 'html' : 'plain'}; charset="utf-8"\r\n\r\n${text}`;
  if (!opt.attachments?.length) return Buffer.from(`${hdrs.join('\r\n')}\r\n${body}\r\n`);
  const b = `mix-${randomUUID()}`;
  const parts = opt.attachments.map((f) => {
    const rfc = f.contentType === 'message/rfc822';
    return `Content-Type: ${f.contentType}\r\nContent-Disposition: attachment; filename="${f.filename}"\r\nContent-Transfer-Encoding: ${rfc ? '8bit' : 'base64'}\r\n\r\n${f.content.toString(rfc ? 'utf8' : 'base64')}`;
  });
  const mime = [body, ...parts].map((p) => `--${b}\r\n${p}`).join('\r\n');
  return Buffer.from(
    `${hdrs.join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${b}"\r\n\r\n${mime}\r\n--${b}--\r\n`,
  );
}
