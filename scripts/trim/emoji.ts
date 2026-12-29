import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEmoji, readWords, toned } from './emoji/read.ts';
import type { Trim } from './index.ts';

type Emoji = { n: string[]; u: string; v?: string[]; a: string };

const reader = join(import.meta.dirname, 'emoji/read.ts');
const source = join(
  import.meta.dirname,
  '../../node_modules/emoji-picker-react/dist/data/emojis-en.json',
);
const text = (unified: string) =>
  String.fromCodePoint(...unified.split('-').map((part) => parseInt(part, 16)));

function searchWords({ n }: Emoji) {
  const names = Array.from(new Set(n.map((name) => name.toLowerCase())));
  const last = n.at(-1)!.toLowerCase();
  const words = names.filter(
    (name) => name !== last && !names.some((other) => other !== name && other.includes(name)),
  );
  return words.length ? words : [''];
}

function write(
  name: string,
  read: (...input: never[]) => unknown,
  input: unknown[],
  full: unknown,
) {
  if (JSON.stringify(read(...(input as never[]))) !== JSON.stringify({ emojis: full }))
    throw new Error('the smaller emoji data is not the same as the full data');
  return `import { ${name} } from ${JSON.stringify(reader)};\nexport default ${name}(${input.map((item) => JSON.stringify(item)).join(', ')});`;
}

export const emoji: Trim = {
  name: 'emoji-picker-react',
  version: '5.1.4',
  rewrite(path, query) {
    if (path !== 'dist/data/emojis-en.mjs') return null;
    const { emojis } = JSON.parse(readFileSync(source, 'utf8')) as {
      emojis: Record<string, Emoji[]>;
    };
    const all = Object.values(emojis).flat();
    const sizes = Object.fromEntries(
      Object.entries(emojis).map(([key, { length }]) => [key, length]),
    );
    const same = (item: (emoji: Emoji) => object) =>
      Object.fromEntries(Object.entries(emojis).map(([key, list]) => [key, list.map(item)]));
    if (query === '?words')
      return write(
        'readWords',
        readWords,
        [sizes, all.map((item) => searchWords(item).join('|')).join('\n')],
        same((item) => ({ n: searchWords(item) })),
      );
    const versions = Array.from(new Set(all.map(({ a }) => a)));
    const forms = all.map(({ u, v = [] }) => {
      const [first, ...others] = [u, ...v.slice(0, 5)].map(text);
      return others.join() === toned(u).map(text).join() ? `+${first}` : [first, ...others].join();
    });
    return write(
      'readEmoji',
      readEmoji,
      [
        sizes,
        forms.join(' '),
        all.map(({ n }) => n.at(-1)).join('\n'),
        all.map(({ a }) => String.fromCharCode(97 + versions.indexOf(a))).join(''),
        versions,
      ],
      same(({ n, u, v = [], a }) => ({ n: n.slice(-1), u, v: v.slice(0, 5), a })),
    );
  },
};
