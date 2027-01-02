import { EventEmitter } from 'node:events';
import type { Activity } from '../shared/contracts.ts';
import { afterCommit } from './transaction.ts';

type DeltaEvent = {
  type: 'delta';
  ownerId: string;
  channel: string;
  threadId: string;
  turnId: string;
  botId?: string | null;
  text: string;
  streamId?: string;
  done?: boolean;
};
type ActivityEvent = { type: 'activity'; ownerId: string; items: Activity[] };
type TraceEvent = { type: 'trace'; ownerId: string; turnId: string };
type ChromeEvent = { type: 'chrome'; ownerId: string };
export type ServerEvent =
  | { type: 'refresh' }
  | { type: 'working' }
  | DeltaEvent
  | ActivityEvent
  | TraceEvent
  | ChromeEvent
  | DirectChatReplyEvent;

export const events = new EventEmitter<{ event: [ServerEvent] }>();
events.setMaxListeners(50);
export function refresh() {
  events.emit('event', { type: 'refresh' });
}
export function working() {
  events.emit('event', { type: 'working' });
}
export function delta(event: Omit<DeltaEvent, 'type'>) {
  events.emit('event', { type: 'delta', ...event });
}

type DirectChatReplyEvent = {
  type: 'direct_chat_reply';
  ownerId: string;
  kind: 'direct_chat_reply';
  source: 'direct_user_reply';
  completed: true;
  role: 'assistant';
  threadId: string;
  botId: string | null;
  chatId: string;
  messageId: string;
  botName: string;
  text: string;
  createdAt: string;
};

type DirectReplyCompletion = {
  ownerId: string;
  threadId: string;
  botId: string | null;
  sessionId: string;
  source: string;
  sourceId: string | null;
  sourceMessageId: string | null;
  channel: string;
  background: boolean;
  status: string;
  task: boolean;
  scheduled: boolean;
  proactive: boolean;
  completedReplyStreamId?: string;
};

export function queueCompletedDirectChatReply(
  client: object,
  turn: DirectReplyCompletion,
  reply: { id: string; text: string; streamId?: string; botName: string },
) {
  const uuid = (value: unknown) =>
    typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
  if (
    turn.status !== 'succeeded' ||
    turn.source !== 'user' ||
    turn.sourceId !== null ||
    turn.channel !== 'web' ||
    turn.background ||
    turn.task ||
    turn.scheduled ||
    turn.proactive ||
    !turn.ownerId ||
    !uuid(turn.threadId) ||
    !uuid(turn.sourceMessageId) ||
    (turn.botId !== null && !uuid(turn.botId)) ||
    turn.sessionId !== (turn.botId ?? turn.threadId) ||
    !uuid(reply.id) ||
    !uuid(reply.streamId) ||
    reply.streamId !== turn.completedReplyStreamId ||
    !reply.text.trim() ||
    reply.text.length > 100_000
  )
    return;
  const payload = {
    type: 'direct_chat_reply',
    ownerId: turn.ownerId,
    kind: 'direct_chat_reply',
    source: 'direct_user_reply',
    completed: true,
    role: 'assistant',
    threadId: turn.threadId,
    botId: turn.botId,
    chatId: turn.botId ?? 'main',
    messageId: reply.id,
    botName: reply.botName.slice(0, 100),
    text: reply.text,
  } as const;
  afterCommit(client, () =>
    events.emit('event', { ...payload, createdAt: new Date().toISOString() }),
  );
}

export function directChatReplyForOwner(event: ServerEvent, ownerId: string) {
  if (event.type !== 'direct_chat_reply' || event.ownerId !== ownerId) return;
  const { ownerId: _, ...payload } = event;
  return payload;
}
