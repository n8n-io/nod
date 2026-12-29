import { useEffect, useMemo } from 'react';
import type { Element, Root } from 'hast';
import { readMarkdown } from '../lib/message-markdown';
import { onDemand } from '../ui/on-demand';

const full = onDemand(() => import('../../shared/plain-text'));
const inline = new Set(['a', 'strong', 'em', 'code']);

function words(parent: Root | Element): string {
  return parent.children
    .map((node) => {
      if (node.type === 'text') return node.value;
      if (node.type !== 'element') return '';
      if (node.tagName === 'img') return node.properties.alt;
      return inline.has(node.tagName) ? words(node) : ` ${words(node)}`;
    })
    .join('');
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

export function quickPlainText(source: string) {
  const tree = readMarkdown(source);
  return tree && oneLine(words(tree));
}

export function usePlainText(source: string) {
  const quick = useMemo(() => quickPlainText(source), [source]);
  const needed = quick === undefined;
  const reader = full.use(needed);
  useEffect(() => {
    if (needed) full.load().catch(() => {});
  }, [needed]);
  return useMemo(
    () => quick ?? reader?.plainText(source) ?? oneLine(source),
    [source, quick, reader],
  );
}
