import { toUSVString } from 'node:util';

export const jsonbText = (text: string) => toUSVString(text).replaceAll('\0', '\uFFFD');

export const jsonbJson = (value: unknown) =>
  JSON.stringify(value ?? null).replace(/\\(?:\\|u(?:0000|d[89a-f][0-9a-f]{2}))/g, (escape) =>
    escape === '\\\\' ? escape : '\uFFFD',
  );
