import type { Message } from '../../../shared/contracts';
import {
  desktopChatReadCursor,
  saveDesktopChatReadCursor,
  type ChatReadCursor,
} from '../../lib/desktop-bridge';

export type MessageMarker = Pick<Message, 'id' | 'role' | 'createdAt'>;
const epoch = '1970-01-01T00:00:00.000Z';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function parseChatReadCursor(input: unknown): ChatReadCursor | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (
    Object.keys(value).some((key) => key !== 'createdAt' && key !== 'messageIds') ||
    typeof value.createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt) ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    new Date(value.createdAt).toISOString() !== value.createdAt ||
    !Array.isArray(value.messageIds) ||
    value.messageIds.length > 2048 ||
    value.messageIds.some((id) => typeof id !== 'string' || !uuid.test(id))
  )
    return null;
  return { createdAt: value.createdAt, messageIds: [...new Set(value.messageIds)] };
}

export function mergeChatReadCursor(current: ChatReadCursor, next: ChatReadCursor) {
  if (next.createdAt < current.createdAt) return current;
  if (next.createdAt > current.createdAt) return next;
  return {
    createdAt: current.createdAt,
    messageIds: [...new Set([...current.messageIds, ...next.messageIds])],
  };
}

export function latestChatReadCursor(messages: MessageMarker[]): ChatReadCursor {
  return messages.reduce<ChatReadCursor>(
    (cursor, message) =>
      mergeChatReadCursor(cursor, { createdAt: message.createdAt, messageIds: [message.id] }),
    { createdAt: epoch, messageIds: [] },
  );
}

export function unreadChatMessageIds(messages: MessageMarker[], cursor: ChatReadCursor) {
  const read = new Set(cursor.messageIds);
  return new Set(
    messages
      .filter(
        (message) =>
          message.role === 'assistant' &&
          (message.createdAt > cursor.createdAt ||
            (message.createdAt === cursor.createdAt && !read.has(message.id))),
      )
      .map((message) => message.id),
  );
}

export function hasUnreadHistory(
  messages: MessageMarker[],
  hasEarlier: boolean,
  cursor: ChatReadCursor,
) {
  return hasEarlier && !!messages.length && messages[0].createdAt >= cursor.createdAt;
}

function chatReadStorageKey(ownerId: string, threadId: string) {
  return `nod.chat-read.${JSON.stringify([ownerId, threadId])}`;
}

export async function readChatReadCursor(ownerId: string, threadId: string) {
  const native = desktopChatReadCursor(ownerId, threadId);
  const value = native
    ? await native
    : JSON.parse(window.localStorage.getItem(chatReadStorageKey(ownerId, threadId)) ?? 'null');
  if (value === null) return null;
  const cursor = parseChatReadCursor(value);
  if (!cursor) throw new Error('The saved read state could not be read.');
  return cursor;
}

export async function writeChatReadCursor(
  ownerId: string,
  threadId: string,
  cursor: ChatReadCursor,
) {
  const value = parseChatReadCursor(cursor);
  if (!value) throw new Error('The read position is invalid.');
  const native = saveDesktopChatReadCursor(ownerId, threadId, value);
  if (native) await native;
  else window.localStorage.setItem(chatReadStorageKey(ownerId, threadId), JSON.stringify(value));
}
