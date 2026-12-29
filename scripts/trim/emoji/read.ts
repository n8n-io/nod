type Sizes = Record<string, number>;

function groups<Item>(sizes: Sizes, item: (at: number) => Item) {
  let at = 0;
  return {
    emojis: Object.fromEntries(
      Object.entries(sizes).map(([group, length]) => [
        group,
        Array.from({ length }, () => item(at++)),
      ]),
    ),
  };
}

const unified = (text: string) =>
  Array.from(text, (part) => part.codePointAt(0)!.toString(16).padStart(4, '0')).join('-');

export function toned(emoji: string) {
  return ['1f3fb', '1f3fc', '1f3fd', '1f3fe', '1f3ff'].map((tone) =>
    emoji.replace(/^(\w+)(-fe0f)?/, `$1-${tone}`),
  );
}

export function readEmoji(
  sizes: Sizes,
  forms: string,
  names: string,
  ages: string,
  versions: string[],
) {
  const shapes = forms.split(' ');
  const labels = names.split('\n');
  return groups(sizes, (at) => {
    const [first, ...others] = shapes[at].split(',').map(unified);
    const u = first.replace('002b-', '');
    return {
      n: [labels[at]],
      u,
      v: u === first ? others : toned(u),
      a: versions[ages.charCodeAt(at) - 97],
    };
  });
}

export function readWords(sizes: Sizes, words: string) {
  const lines = words.split('\n');
  return groups(sizes, (at) => ({ n: lines[at].split('|') }));
}
