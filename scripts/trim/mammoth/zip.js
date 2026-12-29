import { unzipSync } from 'fflate';

function archive(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('This is not a zip file');
  const start = end - view.getUint32(end + 12, true) - view.getUint32(end + 16, true);
  return bytes.subarray(Math.max(0, start), end + 22 + view.getUint16(end + 20, true));
}

function entryName(name) {
  let text = name;
  if (/[\u0080-\u00FF]/.test(name) && !/[^\u0000-\u00FF]/.test(name))
    try {
      const bytes = Uint8Array.from(name, (char) => char.charCodeAt(0));
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {}
  const path = [];
  for (const [index, part] of text.replaceAll('\\', '/').split('/').entries())
    if (part === '..') path.pop();
    else if (part !== '.' && (part || !index)) path.push(part);
  return path.join('/');
}

export async function loadAsync(buffer) {
  const bytes = archive(new Uint8Array(buffer));
  const names = new Map();
  unzipSync(bytes, {
    filter({ name }) {
      if (!/[\\/]$/.test(name)) names.set(entryName(name), name);
      return false;
    },
  });
  return {
    file(path) {
      const name = names.get(path);
      if (name === undefined) return null;
      return {
        async: async () => unzipSync(bytes, { filter: (entry) => entry.name === name })[name],
      };
    },
  };
}
