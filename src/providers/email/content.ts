import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import PostalMime, { type Address, type Attachment, type Email } from 'postal-mime';
import { MessagingAttachmentError, type MessagingAttachment } from '../../ports/messaging.ts';
import { extractSubaddressTag, normalizeEmailAddress } from '../../shared/email-policy.ts';
import { untrustedBlock } from '../../shared/untrusted.ts';
import { messageIds } from './security.ts';

const maxBytes = 50 * 1024 * 1024;
const maxText = 95_000;
const parseOpts = { forceRfc822Attachments: true, attachmentEncoding: 'arraybuffer' } as const;
const bareCmd = /^\/(?:memory|context|usage|tasks|status|stop|clear)$/i;
const fwdSubj = /^(?:fwd?|wg|tr|rv)(?:\[\d+\]|\(\d+\))?:/i;
const fwdMark =
  /^\s*(?:-{2,}\s*(?:Forwarded message|Weitergeleitete Nachricht|Message transf[eé]r[eé]|Mensaje reenviado)\s*-{2,}|Begin forwarded message:)\s*$/i;
const origMark = /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i;
const hdrFrom = /^\s*(?:From|Von|De):\s*\S/i;
const hdrDate = /^\s*(?:Sent|Date|Gesendet|Datum|Envoyé):\s*\S/i;
const attrStart = /^\s*(?:On|Am|Le|El|Il)\s/i;
const attrEnd = /(?:wrote|schrieb(?:\s[^:]*)?|a\s+[eé]crit|escribi[oó]|ha\s+scritto)\s*:\s*$/i;
const invisible = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const mobileSig =
  /^\s*(?:Sent from my .+|Sent from .+ for (?:iOS|Android)|Get Outlook for .+|Von meinem .+ gesendet|Envoy[eé] de mon .+|Enviado desde mi .+)$/i;
const hideTag = /^(?:head|style|script|title|template)$/;
const blkTag =
  /^(?:address|article|aside|blockquote|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul)$/;
const hideStyle =
  /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|(?:font-size|opacity)\s*:\s*0(?:\.0*)?(?:px|pt|em|rem|%)?\s*(?:!important\s*)?(?:;|$))/i;
const qId = /^(?:divrplyfwdmsg|appendonsend)$/i;
const qCls = /(?:^|\s)(?:gmail_quote|yahoo_quoted)(?:\s|$)/i;

type Node = DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.ParentNode;
const isHidden = (a: { name: string; value: string }) =>
  a.name === 'hidden' || (a.name === 'style' && hideStyle.test(a.value));
const isQuote = (a: { name: string; value: string }) =>
  (a.name === 'id' && qId.test(a.value.trim())) || (a.name === 'class' && qCls.test(a.value));

function htmlText(html: string) {
  const own: string[] = [];
  const full: string[] = [];
  let quoted = false;
  const push = (s: string) => (full.push(s), !quoted && own.push(s));
  const walk = (n: Node) => {
    if ('value' in n && n.nodeName === '#text') return void push(n.value);
    if ('tagName' in n) {
      const t = n.tagName;
      if (hideTag.test(t) || n.attrs.some(isHidden)) return;
      if (t === 'br') return void push('\n');
      if (t === 'blockquote' || n.attrs.some(isQuote)) quoted = true;
      const blk = blkTag.test(t);
      if (blk) push('\n');
      for (const c of n.childNodes) walk(c);
      if (blk) push('\n');
      else if (t === 'td' || t === 'th') push(' ');
    } else if ('childNodes' in n) for (const c of n.childNodes) walk(c);
  };
  walk(parse(html.slice(0, 1024 * 1024)));
  const norm = (a: string[]) =>
    a
      .join('')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  return { own: norm(own), full: norm(full) };
}

function ownerParts(text: string, forward: boolean): { words: string; forwarded?: string } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const words: string[] = [];
  const done = (forwarded?: string) => {
    const kept = words
      .join('\n')
      .replace(/(?:\n\s*(?:_{10,}|-{10,})\s*)+$/, '')
      .trim()
      .split('\n');
    if (kept.length > 1 && mobileSig.test(kept.at(-1)!)) kept.pop();
    const own = kept
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return forwarded ? { words: own, forwarded } : { words: own };
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.replace(invisible, '');
    const isFwd = fwdMark.test(line);
    const hasDate = lines.slice(i + 1, i + 5).some((n) => hdrDate.test(n.replace(invisible, '')));
    if (isFwd || origMark.test(line) || (hdrFrom.test(line) && hasDate))
      return done(isFwd || forward ? lines.slice(i).join('\n').trim() : undefined);
    if (attrEnd.test(line)) {
      if (!attrStart.test(line) && attrStart.test(words.at(-1) ?? '')) words.pop();
      return done();
    }
    if (/^-- ?$/.test(line)) return done();
    if (!/^\s*>/.test(line)) words.push(line);
  }
  return done();
}

const bytesOf = (f: Attachment) =>
  typeof f.content === 'string' ? Buffer.from(f.content) : new Uint8Array(f.content);
const mimeOf = (f: Attachment) =>
  f.mimeType.split(';')[0]!.trim().toLowerCase() || 'application/octet-stream';
const flat = (list?: Address[]) => (list ?? []).flatMap((e) => e.group ?? [e]);
const extText = (e: Email) => e.text?.trim() || (e.html ? htmlText(e.html).full : '');

function collectAttachments(files: Attachment[]): MessagingAttachment[] {
  const out: MessagingAttachment[] = [];
  let total = 0;
  for (const f of files) {
    const bytes = bytesOf(f);
    const mime = mimeOf(f);
    const size = bytes.byteLength;
    const pixel =
      (f.disposition === 'inline' || f.related) && mime.startsWith('image/') && size <= 128;
    if (!size || pixel) continue;
    if (out.length >= 10 || (total += size) > maxBytes)
      throw new MessagingAttachmentError(maxBytes);
    const raw = (f.filename ?? '')
      .split(/[\\/]/)
      .pop()!
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim();
    const base = raw && !/^\.+$/.test(raw) ? raw : '';
    const ext = base
      ? (/\.[^.]{1,15}$/.exec(base)?.[0] ?? '')
      : (/^[a-z0-9]{1,8}$/.exec(mime.split('/')[1] ?? '')?.[0] ?? '');
    const clipped = base.length <= 255 ? base : `${base.slice(0, 255 - ext.length)}${ext}`;
    const name = base ? clipped : `attachment-${out.length + 1}${ext ? `.${ext}` : ''}`;
    out.push({ name, mimeType: mime.slice(0, 200), size, read: async () => bytes });
  }
  return out;
}

export async function parseInboundEmail(input: {
  raw: Buffer;
  mailboxAddress: string;
  senderRole: 'owner' | 'external';
}) {
  const email = await PostalMime.parse(input.raw, parseOpts);
  const subject = (email.subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  const forwards: string[] = [];
  const files: Attachment[] = [];
  const fmt = (l?: Address[]) =>
    flat(l)
      .map((m) => (m.name ? `${m.name} <${m.address}>` : m.address))
      .join(', ');
  for (const f of email.attachments) {
    if (mimeOf(f) !== 'message/rfc822') {
      files.push(f);
      continue;
    }
    const inner = await PostalMime.parse(bytesOf(f), parseOpts);
    const hdr = [
      inner.from && `From: ${fmt([inner.from])}`,
      inner.date && `Date: ${inner.date}`,
      inner.to && `To: ${fmt(inner.to)}`,
      inner.subject && `Subject: ${inner.subject}`,
    ]
      .filter(Boolean)
      .join('\n');
    const txt = [hdr, extText(inner)].filter(Boolean).join('\n\n');
    if (txt) forwards.push(txt);
    files.push(...inner.attachments);
  }
  const attachments = collectAttachments(files);
  const addrs = (l?: Address[]) =>
    flat(l)
      .map((m) => normalizeEmailAddress(m.address ?? ''))
      .filter((a): a is string => Boolean(a));
  const [to, cc] = [addrs(email.to), addrs(email.cc)];
  const deliv = normalizeEmailAddress(email.deliveredTo ?? '');
  const tag = extractSubaddressTag([...(deliv ? [deliv] : []), ...to, ...cc], input.mailboxAddress);
  const meta = [
    subject && `Subject: ${subject}`,
    to.length && `To: ${to.join(', ')}`,
    cc.length && `CC: ${cc.join(', ')}`,
    tag && `Tag: +${tag}`,
  ]
    .filter(Boolean)
    .join('\n');
  let text: string;
  let promptContext: string | undefined;
  if (input.senderRole === 'external') {
    text = [extText(email), ...forwards].filter(Boolean).join('\n\n');
    promptContext = meta || undefined;
  } else {
    const fwd = fwdSubj.test(subject);
    const html = email.html?.trim() ? htmlText(email.html) : undefined;
    const own = html
      ? { words: ownerParts(html.own, fwd).words, forwarded: ownerParts(html.full, fwd).forwarded }
      : ownerParts(email.text ?? '', fwd);
    if (own.forwarded) forwards.unshift(own.forwarded);
    const fb = attachments.length
      ? ''
      : forwards.length
        ? 'Forwarded an email.'
        : 'Sent an email with no body.';
    text = own.words || fb;
    if (!bareCmd.test(own.words) || forwards.length) {
      const m = meta && untrustedBlock('email metadata', meta);
      promptContext =
        [m, ...forwards.map((f) => untrustedBlock('forwarded email', f))]
          .filter(Boolean)
          .join('\n\n') || undefined;
    }
  }
  const [messageId] = messageIds(email.messageId);
  const references = [
    ...new Set([...messageIds(email.references), ...messageIds(email.inReplyTo)]),
  ];
  const replyTo = messageIds(email.inReplyTo)[0] ?? references.at(-1);
  const sentAt = new Date(email.date ?? '');
  return {
    ...(messageId && { messageId }),
    subject,
    references,
    ...(replyTo && { replyTo }),
    text: text.slice(0, maxText),
    ...(promptContext && { promptContext: promptContext.slice(0, maxText) }),
    attachments,
    sentAt: Number.isFinite(sentAt.getTime()) ? sentAt : new Date(),
  };
}
