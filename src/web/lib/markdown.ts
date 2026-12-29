import type { Element, ElementContent, Root, Text } from 'hast';
export { isPlainParagraph } from '../../shared/plain-paragraph';

function eachElement(parent: Root | Element, change: (node: Element) => boolean | void) {
  for (const node of parent.children)
    if (node.type === 'element' && change(node) !== false) eachElement(node, change);
}

const isCode = ({ tagName }: Element) => tagName === 'pre' || tagName === 'code';

function dropBreakNewlines(parent: Element) {
  parent.children.forEach((node, index) => {
    if (node.type !== 'element' || isCode(node)) return;
    const next = parent.children[index + 1];
    if (node.tagName === 'br' && next?.type === 'text') next.value = next.value.replace(/^\n/, '');
    dropBreakNewlines(node);
  });
}

export function rehypeMessageBreaks() {
  return (tree: Root) =>
    eachElement(tree, (node) => {
      if (node.tagName === 'p') dropBreakNewlines(node);
      return node.tagName !== 'p' && node.tagName !== 'table' && !isCode(node);
    });
}

const directed = new Set([
  'p',
  'li',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'table',
  'td',
  'th',
]);

export function textDirection(value: string | Root | Element) {
  let score = 0;
  function count(text: string | Root | Element) {
    if (typeof text === 'string') {
      for (const letter of text.match(/\p{L}/gu) ?? [])
        score +=
          /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(
            letter,
          )
            ? 1
            : -1;
      return;
    }
    for (const child of text.children) {
      if (child.type === 'text') count(child.value);
      else if (child.type === 'element' && child.tagName !== 'code' && child.tagName !== 'pre')
        count(child);
    }
  }
  count(value);
  return score > 0 ? 'rtl' : undefined;
}

export function rehypeTextDirection() {
  return (tree: Root) =>
    eachElement(tree, (node) => {
      if (isCode(node)) return false;
      const dir = directed.has(node.tagName) && textDirection(node);
      if (dir) node.properties = { ...node.properties, dir };
    });
}

export function rehypeDropBlankMessage() {
  return (tree: Root) => {
    if (tree.children.every((child) => child.type === 'text' && /^[\t\n\f\r ]*$/.test(child.value)))
      tree.children = [];
  };
}

function unlinkCode(node: Element) {
  node.children = node.children.flatMap((child) => {
    if (child.type !== 'element') return [child];
    unlinkCode(child);
    return child.tagName === 'a' ? child.children : [child];
  });
}

const filePath = /(?<![\w/:])\/api\/artifacts\/[A-Za-z0-9_-]+(?:[?#][^\s<>"'\[\]()]+)?/g;

function fileLinks({ value }: Text) {
  const parts: ElementContent[] = [];
  let cursor = 0;
  for (const match of value.matchAll(filePath)) {
    if (match.index > cursor) parts.push({ type: 'text', value: value.slice(cursor, match.index) });
    const destination = match[0].replace(/[.,;:!?]+$/, '');
    parts.push({
      type: 'element',
      tagName: 'a',
      properties: { href: destination },
      children: [{ type: 'text', value: destination }],
    });
    cursor = match.index + destination.length;
  }
  if (cursor < value.length) parts.push({ type: 'text', value: value.slice(cursor) });
  return parts;
}

function linkFiles(parent: Root | Element) {
  parent.children = (parent.children as ElementContent[]).flatMap((node) => {
    if (node.type === 'text') return fileLinks(node);
    if (node.type !== 'element') return [node];
    if (isCode(node)) unlinkCode(node);
    else if (!['a', 'script', 'style', 'textarea', 'title'].includes(node.tagName)) linkFiles(node);
    return [node];
  });
}

export function rehypeLocalLinks() {
  return linkFiles;
}
