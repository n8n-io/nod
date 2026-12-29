import { read, utils, type ParsingOptions } from '@e965/xlsx';

export { utils };

export async function readWorkbook(data: ArrayBuffer | string, options: ParsingOptions) {
  try {
    return read(data, { ...options });
  } catch {
    const { read: readAny } = await import('@e965/xlsx/xlsx.mjs');
    return readAny(data, { ...options });
  }
}
