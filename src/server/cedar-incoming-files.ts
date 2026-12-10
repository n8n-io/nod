import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { MessagingAttachment } from '../ports/messaging.ts';
import { cedarChannel, cedarMessageBody } from '../shared/cedar-channel.ts';
import { checkCedarSticker, stickerLimit } from './cedar-sticker.ts';
import { sharedLocation } from '../shared/channel-content.ts';
import { chatClearMarkerSql } from './turn-chain.ts';

export const cedarUploadFileBytes = 50 * 1024 * 1024;
const metadataBytes = 32 * 1024;
const maxFiles = 10;
export const cedarUploadBodyBytes = cedarUploadFileBytes + 64 * 1024;

const reviewedMedia = {
  voice: { mimeType: 'audio/wav', maxBytes: 25 * 1024 * 1024 },
  contact: { mimeType: 'text/vcard', maxBytes: 8 * 1024 },
  location: { mimeType: 'application/json', maxBytes: 1024 },
} as const;
const pin = sharedLocation.pick({ latitude: true, longitude: true }).strict();
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const descriptor = z.strictObject({
  kind: z.enum(['voice', 'contact', 'location', 'sticker']).optional(),
  name: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (name) =>
        Buffer.byteLength(name) <= 255 &&
        name === name.trim() &&
        name !== '.' &&
        name !== '..' &&
        !/[\p{Cc}\p{Cf}/\\]/u.test(name),
    ),
  mimeType: z
    .string()
    .max(127)
    .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/),
  size: z.number().int().min(1).max(cedarUploadFileBytes),
});

const metadata = cedarMessageBody
  .extend({
    text: z
      .string()
      .trim()
      .max(4000)
      .refine((text) => !text.includes('\0')),
    files: z.array(descriptor).min(1).max(maxFiles),
  })
  .refine(
    ({ messageId, replyToMessageId, taskReplyId, chatClearedAt }) =>
      replyToMessageId !== messageId &&
      (!taskReplyId || Boolean(replyToMessageId)) &&
      (chatClearedAt === null ||
        (Buffer.byteLength(chatClearedAt) <= 128 && !chatClearedAt.includes('\0'))),
  );

export class CedarUploadFailure extends Error {
  constructor(
    readonly status: 400 | 409 | 412 | 413 | 422 | 503,
    readonly code: string,
  ) {
    super(code);
  }
}

const invalid = () => new CedarUploadFailure(400, 'invalid_attachment_message');
const tooLarge = () => new CedarUploadFailure(413, 'attachment_message_too_large');

function checkVoice(bytes: Buffer) {
  if (
    bytes.length < 44 ||
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('latin1', 8, 12) !== 'WAVE'
  )
    throw invalid();

  const sampleRate = 16_000;
  const frameBytes = 2;
  const bytesPerSecond = sampleRate * frameBytes;
  let format = false;
  let chunks = 0;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length || ++chunks > 64) throw invalid();
    const type = bytes.toString('latin1', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size + (size % 2);
    if (end > bytes.length) throw invalid();
    if (type === 'fmt ') {
      if (
        format ||
        size !== 16 ||
        bytes.readUInt16LE(start) !== 1 ||
        bytes.readUInt16LE(start + 2) !== 1 ||
        bytes.readUInt32LE(start + 4) !== sampleRate ||
        bytes.readUInt32LE(start + 8) !== bytesPerSecond ||
        bytes.readUInt16LE(start + 12) !== frameBytes ||
        bytes.readUInt16LE(start + 14) !== 16
      )
        throw invalid();
      format = true;
    } else if (type === 'data') {
      if (!format || !size || size % frameBytes || end !== bytes.length) throw invalid();
      if (size > bytesPerSecond * 300) throw tooLarge();
      return;
    } else if (!['FLLR', 'JUNK', 'PAD '].includes(type) || size > 64 * 1024) {
      throw invalid();
    }
    offset = end;
  }
  throw invalid();
}

function checkContact(bytes: Buffer) {
  const [start, version, name, field, end, suffix, ...extra] = utf8.decode(bytes).split('\r\n');
  if (
    start !== 'BEGIN:VCARD' ||
    version !== 'VERSION:3.0' ||
    name !== 'FN:Contact' ||
    end !== 'END:VCARD' ||
    suffix !== '' ||
    extra.length
  )
    throw invalid();
  const match = /^(?:TEL|EMAIL):((?:[^\\;,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\\[\\;,])+)$/u.exec(
    field ?? '',
  );
  const value = match?.[1]?.replace(/\\([\\;,])/g, '$1');
  if (match?.[0] !== field || !value?.trim() || Buffer.byteLength(value) > 254) throw invalid();
}

function checkPin(bytes: Buffer) {
  const text = utf8.decode(bytes);
  if (
    !/^\s*\{\s*"(?:latitude|longitude)"\s*:\s*[-+.\deE]+\s*,\s*"(?:latitude|longitude)"\s*:\s*[-+.\deE]+\s*\}\s*$/.test(
      text,
    ) ||
    !pin.safeParse(JSON.parse(text)).success
  )
    throw invalid();
}

async function reviewedAttachment(
  { kind, ...file }: z.infer<typeof descriptor>,
  bytes: Buffer,
  signal: AbortSignal,
): Promise<MessagingAttachment> {
  const attachment = { ...file, read: async () => bytes };
  switch (kind) {
    case 'sticker':
      await checkCedarSticker(file.mimeType, bytes, signal);
      return { ...attachment, source: 'sticker' };
    case 'voice':
      checkVoice(bytes);
      return { ...attachment, voice: true };
    case 'contact':
      checkContact(bytes);
      return { ...attachment, source: 'contact' };
    case 'location':
      checkPin(bytes);
      return { ...attachment, source: 'location' };
    default:
      return attachment;
  }
}

export function checkCedarUploadRequest(request: FastifyRequest) {
  const length = request.headers['content-length'];
  if (!length || !/^[1-9]\d{0,8}$/.test(length) || !request.isMultipart()) throw invalid();
  if (Number(length) > cedarUploadBodyBytes) throw tooLarge();
}

export async function readCedarUpload(request: FastifyRequest, signal: AbortSignal) {
  let input: z.infer<typeof metadata> | undefined;
  const attachments: MessagingAttachment[] = [];
  const digest = createHash('sha256');
  try {
    for await (const part of request.parts({
      limits: {
        files: maxFiles + 1,
        fields: 2,
        parts: maxFiles + 2,
        fieldSize: metadataBytes,
        fileSize: cedarUploadFileBytes + 1,
      },
    })) {
      signal.throwIfAborted();
      if (part.type === 'field') {
        if (
          input ||
          part.fieldname !== 'message' ||
          part.valueTruncated ||
          typeof part.value !== 'string'
        )
          throw invalid();
        const parsed = metadata.safeParse(JSON.parse(part.value));
        if (!parsed.success) throw invalid();
        input = parsed.data;
        if (input.files.reduce((total, file) => total + file.size, 0) > cedarUploadFileBytes)
          throw tooLarge();
        if (input.files.filter((file) => file.kind === 'voice').length > 1) throw invalid();
        for (const { kind, mimeType, size, name } of input.files) {
          if (!kind) continue;
          if (kind === 'sticker') {
            const limit = stickerLimit(name, mimeType);
            if (!limit) throw invalid();
            if (size > limit) throw tooLarge();
            continue;
          }
          const policy = reviewedMedia[kind];
          if (mimeType !== policy.mimeType) throw invalid();
          if (size > policy.maxBytes) throw tooLarge();
        }
        digest.update(JSON.stringify(input)).update('\0');
        continue;
      }
      const expected = input?.files[attachments.length];
      if (
        !expected ||
        part.fieldname !== 'file' ||
        part.filename !== 'attachment' ||
        part.mimetype !== 'application/octet-stream'
      )
        throw invalid();
      const chunks: Buffer[] = [];
      let read = 0;
      for await (const bytes of part.file) {
        signal.throwIfAborted();
        read += bytes.length;
        if (read > expected.size) throw invalid();
        digest.update(bytes);
        chunks.push(bytes);
      }
      if (part.file.truncated || read !== expected.size) throw invalid();
      const bytes = Buffer.concat(chunks, read);
      attachments.push(await reviewedAttachment(expected, bytes, signal));
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof CedarUploadFailure) throw error;
    throw invalid();
  }
  if (!input || input.files.length !== attachments.length) throw invalid();
  const { files: _, ...message } = input;
  return { message, attachments, digest: digest.digest('hex') };
}

export async function readCedarUploadCounts(
  pool: Pool,
  owner: string,
  thread: string,
  clearMarker: string | null,
  messageIds: string[],
) {
  if (!messageIds.length) return [];
  return (
    await pool.query<{ messageId: string; count: number }>(
      `SELECT m.id AS "messageId", jsonb_array_length(m.attachments) AS count
     FROM messages m
     JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
     JOIN channel_inbox i ON i.message_id=m.id AND i.turn_id=m.turn_id AND i.owner_id=m.owner_id
       AND i.conversation_thread_id=m.thread_id AND i.attachments=m.attachments
     WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.id=ANY($4::uuid[])
       AND m.role='user' AND m.hidden_at IS NULL AND th.archived_at IS NULL
       AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
       AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $3::text
       AND i.provider=$5 AND i.account_id=$6 AND i.sender_id=$7 AND i.state='submitted'
       AND i.new_message->>'attachmentDigest' IS NOT NULL
       AND CASE WHEN jsonb_typeof(m.attachments)='array' THEN jsonb_array_length(m.attachments) BETWEEN 1 AND 10 ELSE false END`,
      [
        owner,
        thread,
        clearMarker,
        messageIds,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
      ],
    )
  ).rows;
}
