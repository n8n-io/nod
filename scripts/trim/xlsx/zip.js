import { unzipSync, zipSync } from 'fflate';

const root = 'Root Entry/';

function cfb_new() {
  return { FullPaths: [root], FileIndex: [{ name: root, type: 5 }] };
}

function cfb_add(zip, path, content) {
  zip.FullPaths.push(root + path);
  zip.FileIndex.push({ name: path.split('/').pop(), type: 2, content });
}

function read(bytes) {
  const names = [];
  const files = unzipSync(bytes, { filter: ({ name }) => names.push(name) });
  if (names.length !== Object.keys(files).length || /[^\0-\x7f]/.test(names.join('')))
    throw new Error('This ZIP file needs the full reader.');
  const zip = cfb_new();
  for (const name of names) cfb_add(zip, name, files[name]);
  return zip;
}

export function zip({ FullPaths, FileIndex }) {
  const files = FullPaths.map((path, index) => [path.slice(root.length), FileIndex[index].content]);
  return zipSync(Object.fromEntries(files.filter(([, content]) => content?.length)), {
    level: 0,
    mtime: new Date(1980, 0, 1),
  }).buffer;
}

export const CFB = { read, utils: { cfb_new, cfb_add } };
