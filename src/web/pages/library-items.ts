import type { Root } from 'mdast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkInlineLinks from 'remark-inline-links';
import { SKIP, visit } from 'unist-util-visit';
import type { Artifact, Message, MessageHistoryPage } from '../../shared/contracts';
import { artifactType, type ArtifactType } from '../../shared/attachment-kind';
import { ownedArtifactUrl } from '../lib/attachment-url';
import { safeMessageLink } from '../lib/safe-link';

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkInlineLinks);

type Cursor = Pick<Message, 'createdAt' | 'id'>;
export function historyUrl(botId: string | null, before?: Cursor) {
  const base = botId ? `/api/bots/${encodeURIComponent(botId)}/messages` : '/api/messages';
  return before
    ? `${base}?${new URLSearchParams({ before: before.createdAt, beforeId: before.id })}`
    : base;
}

export type LibraryItem = {
  id: string;
  title: string;
  createdAt: string;
  type: ArtifactType;
  file: Artifact;
};

export async function libraryPage(
  page: MessageHistoryPage,
  origin: string,
  readArtifact: (id: string) => Promise<Artifact | null>,
) {
  const first = page.messages[0];
  const next = page.hasMore && first ? { id: first.id, createdAt: first.createdAt } : undefined;
  const items: LibraryItem[] = [];
  const files = new Map<string, Promise<Artifact | null>>(
    page.messages.flatMap((message) =>
      message.attachments
        .filter((file) => ownedArtifactUrl(file.url) && file.url === `/api/artifacts/${file.id}`)
        .map((file) => [file.id, Promise.resolve(file)] as const),
    ),
  );
  function add(file: Artifact, createdAt: string) {
    if (
      !ownedArtifactUrl(file.url) ||
      file.url !== `/api/artifacts/${file.id}` ||
      file.source === 'sticker-preview'
    )
      return;
    const type = artifactType(file.mimeType, file.name);
    if (!type) return;
    items.push({
      id: file.id,
      title: file.version?.title || file.name,
      createdAt,
      type: file.version?.type ?? type,
      file,
    });
  }
  for (const message of page.messages.toReversed()) {
    const { createdAt } = message;
    for (const file of message.attachments) add(file, createdAt);
    let text = message.displayText ?? message.audioCaption ?? message.text;
    if (message.presentation) {
      const { presentationText } = await import('../../shared/presentation');
      text += '\n\n' + presentationText(message.presentation);
    }
    if (!text.includes('/api/artifacts/')) continue;
    const references = new Set<string>();
    function reference(url: string) {
      const link = safeMessageLink(url, origin);
      if (link?.kind === 'artifact' && ownedArtifactUrl(link.href))
        references.add(link.href.slice('/api/artifacts/'.length));
    }
    const tree = markdown.runSync(markdown.parse(text)) as Root;
    visit(tree, (node) => {
      if (node.type === 'link' || node.type === 'image') {
        reference(node.url);
        return SKIP;
      }
      if (node.type !== 'text') return;
      const pattern = /(?<![\w/:])\/api\/artifacts\/[A-Za-z0-9_-]+(?:[?#][^\s<>"'\[\]()]+)?/g;
      for (const match of node.value.matchAll(pattern))
        reference(match[0].replace(/[.,;:!?]+$/, ''));
    });
    for (const id of references) {
      let file = files.get(id);
      if (!file) {
        file = readArtifact(id);
        files.set(id, file);
      }
      const artifact = await file;
      if (artifact?.id === id) add(artifact, createdAt);
    }
  }
  return { items: appendItems([], items), next };
}

export function appendItems(current: LibraryItem[], older: LibraryItem[]) {
  const seen = new Set(current.map((item) => item.id));
  const result = [...current];
  for (const item of older) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}
