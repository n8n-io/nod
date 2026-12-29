import type { JSONContent } from '@tiptap/core';

const formatted =
  /[\\*_~`[\]]|\.\p{L}{2}|\/\/|[ps]:\/|\/api\/|\S@\S|www\.|<!|—-|^\s*(?:[#=>|]|:-|[-+][-:|\s]|\d+\.\s)|\n[\t ]*(?:[-+]|\d+\.)\s/iu;

export function plainDisplay(value: string) {
  if (formatted.test(value)) return;
  return value
    .replace(/&(?=[#a-z])|<(?=[!/?a-z])/gi, '\\$&')
    .replace(/^([\t ]*)(\d+\)|(?:[-+]|\d+\.)$)/, (_, space: string, mark: string) => {
      return `${space}${mark.slice(0, -1)}\\${mark.at(-1)}`;
    })
    .replace(/^[\t ]|[\t ]$/g, (space) => (space === ' ' ? '&#x20;' : '&#x9;'))
    .replaceAll('\n', '<br>')
    .concat(value.endsWith('\n') ? '\n' : '');
}

export function plainContent(value: string): JSONContent | undefined {
  if (!value) return { type: 'doc', content: [] };
  if (!value.includes('\n') && plainDisplay(value) === value)
    return {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
    };
}

export function plainNodes(value: string): JSONContent[] {
  return value
    .split('\n')
    .flatMap((line, index) => [
      ...(index ? [{ type: 'hardBreak' }] : []),
      ...(line ? [{ type: 'text', text: line }] : []),
    ]);
}

export function plainText(content?: JSONContent) {
  const [paragraph, ...more] = content?.content ?? [];
  const nodes = paragraph?.content ?? [];
  if (
    !content ||
    more.length ||
    (paragraph && paragraph.type !== 'paragraph') ||
    nodes.some(({ type, marks }) => marks?.length || (type !== 'text' && type !== 'hardBreak'))
  )
    return;
  return nodes.map(({ text }) => text ?? '\n').join('');
}
