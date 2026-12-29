import type { Element, Root, RootContent } from 'hast';
import { isConnectionBridge } from './connection-url';
import { safeMessageLink, type SafeLink, type SetupKind } from './safe-link';
export { safeMessageLink, type SetupKind } from './safe-link';

const appLabel = /^Connect [\p{L}\p{N}][\p{L}\p{N} .&()+-]{0,79}$/u;

export function setupLink(
  link: SafeLink,
  text: string,
): { href: string; setup: SetupKind; label: string } | null {
  const label = text.trim().replace(/\s+/g, ' ');
  const app = {
    href: link.href,
    setup: 'app',
    label: appLabel.test(label) ? label : 'Connect app',
  } as const;
  if (link.kind === 'external') {
    const url = new URL(link.href);
    return isConnectionBridge(url) ? app : null;
  }
  if (link.kind !== 'setup') return null;
  if (link.setup === 'app') return app;
  return {
    href: link.href,
    setup: link.setup,
    label: label && !label.includes(link.href) ? label : 'Open Vault',
  };
}

export function messageLinkText(children: RootContent[]): string {
  return children
    .map((child) =>
      child.type === 'text'
        ? child.value
        : 'children' in child
          ? messageLinkText(child.children)
          : '',
    )
    .join('');
}

const setupLinksCache = new Map<
  string,
  readonly { href: string; setup: SetupKind; label: string }[]
>();
const setupLinkCandidate = /\]\(|\]\s*:|:\/\/|<a\b/i;

export function messageSetupLinks(text: string, origin: string, read: (text: string) => Root) {
  if (!setupLinkCandidate.test(text)) return [];
  const cacheKey = `${origin}\0${text}`;
  const cached = setupLinksCache.get(cacheKey);
  if (cached) return cached.slice();
  const actions = new Map<string, { href: string; setup: SetupKind; label: string }>();
  const collect = (parent: Root | Element) => {
    for (const node of parent.children) {
      if (node.type !== 'element' || node.tagName === 'code' || node.tagName === 'pre') continue;
      if (node.tagName === 'a' && typeof node.properties.href === 'string') {
        const link = safeMessageLink(node.properties.href, origin);
        const setup = link && setupLink(link, messageLinkText(node.children));
        if (setup && !actions.has(setup.href)) actions.set(setup.href, setup);
      }
      collect(node);
    }
  };
  collect(read(text));
  const result = Object.freeze([...actions.values()]);
  if (setupLinksCache.size >= 256) setupLinksCache.clear();
  setupLinksCache.set(cacheKey, result);
  return result.slice();
}
