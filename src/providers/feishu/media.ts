import type { Readable } from 'node:stream';
import { MessagingAttachmentError } from '../../ports/messaging.ts';
import { imageMimeType } from '../../shared/files.ts';

export const feishuDownloadBytes = 50 * 1024 * 1024;
export const feishuImageBytes = 10 * 1024 * 1024;
export const feishuUploadBytes = 30 * 1024 * 1024;

export function feishuOggOpus(bytes: Uint8Array) {
  if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') !== 'OggS') return false;
  const offset = 27 + (bytes[26] ?? 0);
  return (
    bytes.length >= offset + 8 &&
    Buffer.from(bytes.subarray(offset, offset + 8)).toString('latin1') === 'OpusHead'
  );
}

export async function feishuReadLimited(
  stream: Readable,
  limit: number,
  signal: AbortSignal | undefined,
) {
  const abort = () => stream.destroy();
  signal?.addEventListener('abort', abort, { once: true });
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    signal?.throwIfAborted();
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += bytes.length;
      if (total > limit) {
        stream.destroy();
        throw new MessagingAttachmentError(limit);
      }
      chunks.push(bytes);
    }
    signal?.throwIfAborted();
    return Buffer.concat(chunks);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }
}

export function feishuOutboundKind(
  file: { mimeType: string },
  bytes: Uint8Array,
): 'image' | 'audio' | 'video' | 'file' {
  if (imageMimeType(bytes) && bytes.length <= feishuImageBytes) return 'image';
  if (feishuOggOpus(bytes)) return 'audio';
  if (file.mimeType.split(';')[0]!.trim().toLowerCase() === 'video/mp4') return 'video';
  return 'file';
}
