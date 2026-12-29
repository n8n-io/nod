import { randomUUID } from 'node:crypto';
import type { RuntimeContext } from '../ports/agent.ts';
import type { Presentation } from '../shared/presentation.ts';
import {
  endsWithNoReplyLine,
  isNoReplyMarker,
  isQuietReply,
  mixesNoReply,
} from '../shared/quiet-reply.ts';
import type { ReplyDelivery } from './turn.ts';
import type { TurnState } from './turn-state.ts';

export const isQuietNudgeReply = (value: string) => {
  if (isQuietReply(value) || endsWithNoReplyLine(value)) return true;
  const trimmed = value.trim();
  return (
    trimmed.length <= 160 &&
    !/[\r\n]/.test(trimmed) &&
    /^(?:there\s+(?:is|are)\s+)?(?:nothing(?:\s+(?:new|urgent|notable|important))?\s+to\s+(?:send|report|share|deliver|flag|alert|message|notify)|no\s+(?:new\s+)?(?:updates?|alerts?|changes?|messages?|items?|results?)(?:\s+to\s+(?:send|report|share|deliver))?|stay(?:ing)?\s+(?:quiet|silent)|no\s+(?:message|reply|alert|action)\s+(?:is\s+)?(?:needed|required|necessary)|nothing\s+(?:has\s+)?changed)(?:\s+(?:right\s+now|at\s+this\s+time|this\s+time|today|for\s+now|yet))?[.!]?$/i.test(
      trimmed,
    )
  );
};
export const stripToolMarkup = (text: string) =>
  text
    .replace(
      /(`+|~{3,})[\s\S]*?(?:\1|$)|<((?:antml:)?(?:invoke|function_calls))\b[^<>\r\n]*>[\s\S]*?<\/\2>|(?:<(?:antml:)?(?:function_calls|(?:invoke|parameter) name="[^"<>\r\n]+")>\s*)+$/g,
      (match, code) => (code ? match : ''),
    )
    .replace(/[\u200b\ufeff]+$/g, '')
    .trim();
const words = (text: string) => new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);
export const restates = (text: string, earlier: string) => {
  if (text === earlier) return true;
  if (!earlier) return false;
  const lower = (set: Set<string>) => new Set([...set].map((word) => word.toLowerCase()));
  const [a, b] = [lower(words(text)), lower(words(earlier))];
  if (a.size < 6 || !b.size) return false;
  for (const word of a) if (!b.has(word)) return false;
  return true;
};

export function turnReply({
  state,
  context,
  signal,
  speaks,
}: {
  state: TurnState;
  context: RuntimeContext;
  signal: AbortSignal;
  speaks: boolean;
}) {
  const persistedStreams = new Set<string>();
  const isPlaceholder = (value: string) =>
    Boolean(context.scheduledRun) && !/[\p{L}\p{N}]/u.test(stripToolMarkup(value));
  const mixesMarker = (value: string) =>
    Boolean(context.scheduledRun) && mixesNoReply(stripToolMarkup(value));
  const isSilent = (value: string) => isNoReplyMarker(value) || mixesMarker(value);
  const deliverReply = async (
    text: string,
    id?: string,
    replyToMessageId?: string | null,
    presentation?: Presentation,
    handoff?: boolean,
  ): Promise<ReplyDelivery> => {
    signal.throwIfAborted();
    const trimmed = stripToolMarkup(text);
    const visual = presentation ? JSON.stringify(presentation) : '';
    const outcome: ReplyDelivery['presentation'] = presentation ? 'original' : 'none';
    const sameTarget =
      !replyToMessageId || !state.lastReplyTo || replyToMessageId === state.lastReplyTo;
    if (trimmed && !visual && isPlaceholder(trimmed))
      return { delivered: false, presentation: outcome, withheld: true };
    if (!visual && isNoReplyMarker(trimmed)) {
      state.silenced = true;
      state.quietSends++;
      return { delivered: false, presentation: outcome, quiet: true };
    }
    if (
      (!trimmed && !visual) ||
      (sameTarget &&
        restates(trimmed, state.lastReply) &&
        (!visual || visual === state.lastPresentation))
    )
      return { delivered: false, presentation: outcome };
    if (handoff) await context.reply(trimmed, id, replyToMessageId, presentation, true);
    else await context.reply(trimmed, id, replyToMessageId, presentation);
    state.lastPresentation = visual;
    state.lastReplyTo = replyToMessageId;
    if (id) persistedStreams.add(id);
    state.lastReply = trimmed;
    return { delivered: true, presentation: outcome };
  };
  const flushText = (holdMarker = false) => {
    if (state.bufferedText && !state.stopped && speaks) {
      const marker = isSilent(state.streamedText + state.bufferedText);
      if (marker && holdMarker) return;
      if (
        !marker &&
        (state.speakNext || state.owed.length) &&
        (state.taskStartRevision !== state.requestRevision || state.owed.length)
      )
        context.delta(state.bufferedText, (state.streamId ??= randomUUID()));
      state.streamedText += state.bufferedText;
    }
    state.bufferedText = '';
  };
  const queueStreamReply = (text: string, id: string) => {
    state.streamSubmitted = true;
    if (!context.taskContext) {
      state.spoke = true;
    }
    state.pendingReplies = state.pendingReplies
      .then(async () => {
        if (mixesMarker(text)) state.heldText = text;
        else await deliverReply(text, id);
      })
      .finally(() => {
        if (!persistedStreams.delete(id)) context.delta('', id, true);
      });
    void state.pendingReplies.catch(() => {});
  };
  const completeStream = () => {
    flushText();
    if (state.streamId && speaks && !state.streamSubmitted) context.delta('', state.streamId, true);
    state.streamId = undefined;
    state.streamedText = '';
    state.streamSubmitted = false;
  };
  return {
    isPlaceholder,
    isSilent,
    mixesMarker,
    deliverReply,
    flushText,
    queueStreamReply,
    completeStream,
  };
}
