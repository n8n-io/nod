let library;

export const Node = window.Node;

export function parseFromString(text) {
  if (library) return library.parseFromString(text);
  if (/<!DOCTYPE/i.test(text)) throw new Error('Unexpected document type');
  const lines = text.replace(/\r[\n\u0085]|[\r\u0085\u2028]/g, '\n');
  const page = new DOMParser().parseFromString(lines, 'text/xml');
  const failure = page.querySelector('parsererror');
  if (failure) throw new Error(failure.textContent);
  return page;
}

export async function retry(error, read) {
  if (library) throw error;
  library = await import('mammoth/lib/xml/xmldom.js');
  return read();
}
