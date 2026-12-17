import type { Nodes } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkInlineLinks from 'remark-inline-links';
import remarkStringify from 'remark-stringify';
import { loopbackHost } from '../shared/loopback.ts';
import { appPagePath, appPages, appPageUrl } from '../shared/app-links.ts';

const markdown = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkStringify, { bullet: '-', emphasis: '*', fences: true });

function hasReference(node: Nodes): boolean {
  return (
    node.type === 'linkReference' ||
    node.type === 'imageReference' ||
    ('children' in node && node.children.some(hasReference))
  );
}

export function channelText(text: string) {
  if (text.includes(']:')) {
    const tree = markdown.parse(text);
    if (hasReference(tree)) {
      remarkInlineLinks()(tree);
      text = markdown.stringify(tree);
    }
  }
  let secureAction = false;
  let artifact = false;
  const privateUrl = (value: string) => {
    let url: URL;
    try {
      url = new URL(value, 'https://nod.invalid');
    } catch {
      try {
        url = new URL(
          value.replace(/[\p{Terminal_Punctuation}\p{Pf}\p{Pe}'"\x60]+$/u, ''),
          'https://nod.invalid',
        );
      } catch {
        return false;
      }
    }
    if (url.pathname.startsWith('/api/artifacts/')) {
      artifact = true;
      return true;
    }
    if (loopbackHost(url.hostname.replace(/\.$/u, ''))) {
      secureAction = true;
      return true;
    }
    if (
      /^\/(?:vault|credentials|payments|approvals)\//.test(url.pathname) ||
      url.pathname === '/browser' ||
      (['/vault', '/trust'].includes(url.pathname) && url.searchParams.has('add'))
    ) {
      if (!/^https?:\/\//.test(value)) {
        secureAction = true;
        return true;
      }
    }
    return false;
  };
  const safe = text
    .replace(
      /\[((?:\\.|[^\]\\])*)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g,
      (match, label: string, url: string) => {
        const path = appPagePath(url);
        if (path) {
          const page = appPages[path as keyof typeof appPages];
          return `${page && label !== page ? `${label} (${page})` : label}: ${appPageUrl(path)}`;
        }
        return privateUrl(url) ? label : match;
      },
    )
    .replace(
      /https?:\/\/[^\s)]+|(?<![\p{L}\p{N}_.~/-])\/(?:api\/artifacts|vault|trust|browser(?![\p{L}\p{N}_-])|credentials|payments|approvals)[^\s)]*/gu,
      (url) => (privateUrl(url) ? '' : url),
    );
  return { text: safe.trim(), secureAction, artifact };
}
