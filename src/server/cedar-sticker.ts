import { extname } from 'node:path';
import { decodeSticker, stickerBytes } from '../shared/sticker.ts';

export function stickerLimit(name: string, mime: string) {
  switch (extname(name).toLowerCase()) {
    case '.webp':
      return mime === 'image/webp' ? 512 * 1024 : 0;
    case '.webm':
      return mime === 'video/webm' ? 256 * 1024 : 0;
    case '.tgs':
      return mime === 'application/x-tgsticker' ? stickerBytes : 0;
    default:
      return 0;
  }
}

function staticWebP(bytes: Buffer) {
  if (
    bytes.length < 20 ||
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('latin1', 8, 12) !== 'WEBP'
  )
    return false;
  let image = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false;
    const type = bytes.toString('latin1', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > bytes.length || type === 'ANIM' || type === 'ANMF') return false;
    if (
      type === 'VP8X' &&
      (start !== 20 ||
        size !== 10 ||
        bytes[start] & 2 ||
        bytes.readUIntLE(start + 4, 3) >= 512 ||
        bytes.readUIntLE(start + 7, 3) >= 512)
    )
      return false;
    if (type === 'VP8 ' || type === 'VP8L') {
      if (image) return false;
      if (type === 'VP8 ') {
        if (size < 10 || bytes.readUIntBE(start + 3, 3) !== 0x9d012a) return false;
        const width = bytes.readUInt16LE(start + 6) & 0x3fff;
        const height = bytes.readUInt16LE(start + 8) & 0x3fff;
        if (!width || !height || width > 512 || height > 512) return false;
      } else {
        if (size < 5 || bytes[start] !== 0x2f) return false;
        const dimensions = bytes.readUInt32LE(start + 1);
        if ((dimensions & 0x3fff) >= 512 || ((dimensions >>> 14) & 0x3fff) >= 512) return false;
      }
      image = true;
    }
  }
  return image;
}

type Element = { id: number; data: Buffer };

function elements(bytes: Buffer) {
  const output: Element[] = [];
  let offset = 0;
  const integer = (identifier: boolean) => {
    const head = bytes[offset++];
    const width = Math.clz32(head) - 23;
    if (!head || width > (identifier ? 4 : 8) || offset + width - 1 > bytes.length)
      throw new Error('Invalid WebM element.');
    let value = identifier ? head : head & (0xff >>> width);
    let unknown = !identifier && value === 0xff >>> width;
    for (let index = 1; index < width; index++) {
      const digit = bytes[offset++];
      unknown &&= digit === 255;
      value = value * 256 + digit;
    }
    if (unknown) return -1;
    if (!Number.isSafeInteger(value)) throw new Error('Invalid WebM element size.');
    return value;
  };
  while (offset < bytes.length) {
    const id = integer(true);
    const size = integer(false);
    if (size < 0 && id !== 0x18538067 && id !== 0x1f43b675) throw new Error('Invalid WebM size.');
    const end = size < 0 ? bytes.length : offset + size;
    if (end > bytes.length || output.length >= 4096) throw new Error('Invalid WebM structure.');
    output.push({ id, data: bytes.subarray(offset, end) });
    offset = end;
  }
  return output;
}

function videoWebM(bytes: Buffer) {
  const [header, segment, extra] = elements(bytes);
  if (
    header?.id !== 0x1a45dfa3 ||
    segment?.id !== 0x18538067 ||
    extra ||
    !elements(header.data).some((e) => e.id === 0x4282 && e.data.equals(Buffer.from('webm')))
  )
    return false;
  const content = elements(segment.data);
  const tracks = content.filter((e) => e.id === 0x1654ae6b);
  if (tracks.length !== 1 || !content.some((e) => e.id === 0x1f43b675 && e.data.length > 0))
    return false;
  const entries = elements(tracks[0].data).filter((e) => e.id === 0xae);
  if (entries.length !== 1) return false;
  const track = elements(entries[0].data);
  const number = (items: Element[], id: number) => {
    const field = items.find((e) => e.id === id)?.data;
    return field?.length && field.length <= 4 ? field.readUIntBE(0, field.length) : 0;
  };
  const video = track.find((e) => e.id === 0xe0);
  if (
    !video ||
    number(track, 0x83) !== 1 ||
    !track.some((e) => e.id === 0x86 && e.data.equals(Buffer.from('V_VP9')))
  )
    return false;
  const dimensions = elements(video.data);
  return [0xb0, 0xba].every((id) => {
    const value = number(dimensions, id);
    return value > 0 && value <= 512;
  });
}

export async function checkCedarSticker(mime: string, bytes: Buffer, signal: AbortSignal) {
  if (mime === 'application/x-tgsticker') {
    await decodeSticker(bytes, signal);
  } else if (!(mime === 'image/webp' ? staticWebP(bytes) : videoWebM(bytes))) {
    throw new Error('Invalid sticker container.');
  }
}
