import type { Message, MessageHistoryPage } from '../../../shared/contracts';
import type { ChatReadCursor } from '../../lib/desktop-bridge';
import { api } from '../../lib/api';
import { hasUnreadHistory, unreadChatMessageIds, type MessageMarker } from './chat-unread';

type LoadPage = (before: MessageMarker, signal: AbortSignal) => Promise<MessageHistoryPage>;

export function historyPages(path: string, threadId: string): LoadPage {
  return (before, signal) => {
    const query = new URLSearchParams({
      threadId,
      before: before.createdAt,
      beforeId: before.id,
    });
    return api<MessageHistoryPage>(`${path}?${query}`, { signal });
  };
}

async function* unreadPages(
  messages: MessageMarker[],
  hasMore: boolean,
  cursor: ChatReadCursor,
  load: LoadPage,
  signal: AbortSignal,
) {
  while (hasUnreadHistory(messages, hasMore, cursor)) {
    signal.throwIfAborted();
    const before = messages[0];
    const next = await load(before, signal);
    signal.throwIfAborted();
    const first = next.messages[0];
    if (
      next.hasMore &&
      (!first ||
        first.createdAt > before.createdAt ||
        (first.createdAt === before.createdAt && first.id >= before.id))
    )
      throw new Error('Message history did not advance.');
    ({ messages, hasMore } = next);
    yield next;
  }
}

export async function reconcileUnreadChat(
  messages: MessageMarker[],
  hasEarlier: boolean,
  cursor: ChatReadCursor,
  load: LoadPage,
  signal: AbortSignal,
  progress: (count: number) => void,
) {
  const unread = unreadChatMessageIds(messages, cursor);
  if (unread.size < 100)
    for await (const page of unreadPages(messages, hasEarlier, cursor, load, signal)) {
      for (const id of unreadChatMessageIds(page.messages, cursor)) unread.add(id);
      progress(Math.min(unread.size, 100));
      if (unread.size >= 100) break;
    }
  return Math.min(unread.size, 100);
}

export async function loadUnreadChatBoundary(
  messages: Message[],
  hasEarlier: boolean,
  cursor: ChatReadCursor,
  load: LoadPage,
  signal: AbortSignal,
) {
  let hasMore = hasEarlier;
  const collected = new Map(messages.map((message) => [message.id, message]));
  for await (const page of unreadPages(messages, hasEarlier, cursor, load, signal)) {
    for (const message of page.messages) collected.set(message.id, message);
    hasMore = page.hasMore;
  }
  const ordered = [...collected.values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  return {
    messages: ordered,
    hasMore,
    messageId: unreadChatMessageIds(ordered, cursor).values().next().value ?? null,
  };
}
