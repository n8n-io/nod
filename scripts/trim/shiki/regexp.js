import { EmulatedRegExp } from 'oniguruma-to-es';

function create(source, flags = 'dgu', options = {}) {
  return new EmulatedRegExp(source, flags, { lazyCompile: source.length >= 3000, ...options });
}

export function toRegExp(pattern) {
  if (pattern[0] !== '*') return create(pattern);
  const [body, ...marks] = pattern.slice(1).match(/(?:\\[^]|[^\\|])+/g);
  const captures = [];
  let variant = 0;
  for (const mark of marks)
    if (mark[0] === '=')
      captures.push(
        mark
          .slice(1)
          .replace(/\\([^])/g, '$1')
          .replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'),
      );
    else variant = variant * 2 + Number(mark[1] !== '\uFFFF');
  const variants = body.split('Ж').map((text) => text.split('Ш'));
  const [text, flags, options] = variants[variant];
  const encoded = text[0] === 'Б' ? variants[0][0].replaceAll('\uFFFF', text.slice(1)) : text;
  const hiddenCaptures = [];
  let groups = 0;
  const source = encoded
    .replaceAll('Д', '\\')
    .replaceAll('Ф', '|')
    .replace(/\\[^]|\[(?:\\[^]|[^\]])*\]|\((?!\?(?:[^<]|<[=!]))(Ю?)/g, (text, hidden) => {
      if (hidden !== undefined) groups += 1;
      if (hidden) hiddenCaptures.push(groups);
      return hidden ? '(' : text;
    })
    .replace(/[\uE000-\uE0FF]/g, (mark) => captures[mark.charCodeAt(0) - 0xe000]);
  return create(source, flags || undefined, { hiddenCaptures, ...JSON.parse(options || '{}') });
}
