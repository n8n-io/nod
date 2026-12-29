import { flushSync } from 'react-dom';
import type { Message } from '../../../shared/contracts';
import { api, ApiError, errorMessage } from '../../lib/api';
import type { ChatReadCursor } from '../../lib/desktop-bridge';
import { mergeMessages } from './chat-messages';
import { unreadChatMessageIds } from './chat-unread';
import type { ChatContext, HistoryReload, HistoryRequest, UnreadVisit } from './context';
import { historyPages, loadUnreadChatBoundary } from './unread-history';

function showMessages(
  { threadId, hiddenMessageIds, anchorHistoryPage }: ChatContext,
  epoch: number,
  messages: Message[],
  hasMore: (merged: Message[], current?: boolean) => boolean | undefined = (_, current) => current,
) {
  anchorHistoryPage((current) => {
    const shown = current.threadId === threadId && current.epoch === epoch ? current : undefined;
    const merged = mergeMessages(shown?.messages ?? [], messages, hiddenMessageIds.current);
    return {
      threadId,
      epoch,
      messages: merged,
      hasMore: hasMore(merged, shown?.hasMore),
    };
  });
}

export async function loadEarlier(context: ChatContext, request: HistoryRequest) {
  const {
    threadId,
    historyEpoch: epoch,
    messagesUrl,
    persistedMessages,
    hiddenMessageIds,
    hiddenHistory,
    historyVersion,
    historyRequest,
    historyCursor,
    threadRef,
    setLoadingHistory,
    setHistoryError,
  } = context;
  const first = persistedMessages[0];
  const { signal } = request.controller;
  const current = () =>
    !signal.aborted &&
    request.version === historyVersion.current &&
    hiddenHistory.current.epoch === epoch &&
    threadRef.current === threadId;
  try {
    const result = await historyPages(messagesUrl, threadId)(first, signal);
    if (!current()) return;
    const progressed =
      mergeMessages(persistedMessages, result.messages, hiddenMessageIds.current)[0]?.id !==
      first.id;
    historyRequest.current = null;
    flushSync(() => {
      showMessages(context, epoch, result.messages, () => result.hasMore && progressed);
      setLoadingHistory(false);
    });
  } catch (cause) {
    if (current()) setHistoryError(errorMessage(cause));
  } finally {
    if (historyRequest.current === request) {
      historyRequest.current = null;
      if (signal.aborted || request.version !== historyVersion.current)
        historyCursor.current = null;
      if (hiddenHistory.current.epoch === epoch) setLoadingHistory(false);
    }
  }
}

function atOrBefore(
  message: Pick<Message, 'id' | 'createdAt'>,
  boundary: Pick<Message, 'id' | 'createdAt'>,
) {
  const difference = Date.parse(message.createdAt) - Date.parse(boundary.createdAt);
  return difference < 0 || (difference === 0 && message.id <= boundary.id);
}

export async function reloadHistory(
  context: ChatContext,
  request: HistoryReload,
  oldest: Pick<Message, 'id' | 'createdAt'>,
  before: Message | undefined,
) {
  const { threadId, messagesUrl, hiddenMessageIds, hiddenHistory, historyReload } = context;
  const { epoch, controller } = request;
  const current = () => !controller.signal.aborted && hiddenHistory.current.epoch === epoch;
  const load = historyPages(messagesUrl, threadId);
  try {
    let messages: Message[] = [];
    let hasMore = false;
    for (let page = 0; before && page < 5; page++) {
      const result = await load(before, controller.signal);
      if (!current()) return;
      messages = mergeMessages(messages, result.messages, hiddenMessageIds.current);
      hasMore = result.hasMore;
      const first = messages[0];
      if (!first || !hasMore || atOrBefore(first, oldest) || atOrBefore(before, first)) break;
      before = first;
    }
    if (current()) showMessages(context, epoch, messages, () => hasMore);
  } catch (cause) {
    if (current()) context.setHistoryError(errorMessage(cause));
  } finally {
    if (historyReload.current === request) {
      historyReload.current = null;
      if (hiddenHistory.current.epoch === epoch) context.setLoadingHistory(false);
    }
  }
}

export async function checkReplyTargets(
  context: ChatContext,
  ids: string[],
  focusVersion: number,
  signal: AbortSignal,
) {
  const {
    threadId,
    historyEpoch: epoch,
    aroundScope,
    replyTo,
    focusTarget,
    focusRequest,
    hiddenHistory,
    threadRef,
    setFocusTarget,
  } = context;
  const current = () =>
    !signal.aborted && threadRef.current === threadId && hiddenHistory.current.epoch === epoch;
  await Promise.all(
    ids.map(async (id) => {
      const focused = () => focusTarget?.id === id && focusRequest.current === focusVersion;
      const unfocus = () => setFocusTarget((target) => (target?.id === id ? null : target));
      try {
        const messages = await api<Message[]>(
          `/api/messages/around/${encodeURIComponent(id)}${aroundScope}`,
          { signal },
        );
        if (!current()) return;
        if (!messages.some((message) => message.id === id)) {
          context.retireReplyTarget(id);
          return;
        }
        confirmReplyTarget(context, id, epoch);
        if (focused() || replyTo?.id === id) showMessages(context, epoch, messages);
      } catch (cause) {
        if (!current()) return;
        if (cause instanceof ApiError && cause.status === 404) {
          context.retireReplyTarget(id);
          if (focused()) {
            unfocus();
            context.forgetReturn();
          }
          return;
        }
        if (replyTo?.id === id) context.setFailedReplyValidation({ threadId, epoch, id });
        if (focused()) {
          unfocus();
          context.setError(errorMessage(cause));
        }
      }
    }),
  );
}

export async function findUnread(
  context: ChatContext,
  visit: UnreadVisit,
  cursor: ChatReadCursor,
  messages: Message[],
  hasEarlier: boolean,
  signal: AbortSignal,
) {
  const { threadId, historyEpoch: epoch, currentUnreadVisit, hiddenHistory } = context;
  const current = () =>
    !signal.aborted &&
    currentUnreadVisit.current === visit &&
    hiddenHistory.current.epoch === epoch;
  try {
    const result = await loadUnreadChatBoundary(
      messages,
      hasEarlier,
      cursor,
      historyPages(context.messagesUrl, threadId),
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    );
    if (!current()) return;
    flushSync(() => {
      showMessages(context, epoch, result.messages, (merged, hasMore) =>
        merged[0]?.id === result.messages[0]?.id ? result.hasMore : hasMore,
      );
      context.setUnreadHistory({
        visit,
        messageIds: [...unreadChatMessageIds(result.messages, cursor)],
      });
    });
  } catch (cause) {
    if (current()) context.setUnreadFailure({ visit, error: errorMessage(cause) });
  }
}

export async function findMessage(
  context: ChatContext,
  id: string,
  taskId: string | undefined,
  version: number,
) {
  const { aroundScope, focusRequest, focusLoading, hiddenHistory, threadRef } = context;
  const threadId = threadRef.current;
  const { epoch } = hiddenHistory.current;
  const current = () =>
    threadId === threadRef.current &&
    epoch === hiddenHistory.current.epoch &&
    version === focusRequest.current;
  try {
    const messages = await api<Message[]>(`/api/messages/around/${id}${aroundScope}`);
    if (!current()) return;
    focusLoading.current = false;
    showMessages({ ...context, threadId }, epoch, messages);
    context.setFocusTarget({ id, pages: 0, taskId });
  } catch (cause) {
    if (!current()) return;
    focusLoading.current = false;
    context.setError(errorMessage(cause));
  }
}

export function confirmReplyTarget(context: ChatContext, id: string, epoch: number) {
  const { threadId, replyTo, focusTarget, optimistic, targetValidation } = context;
  if (context.threadRef.current !== threadId || context.hiddenHistory.current.epoch !== epoch)
    return;
  if (targetValidation.current.confirmedTargetIds.has(id)) return;
  const confirmedTargetIds = new Set(targetValidation.current.confirmedTargetIds);
  confirmedTargetIds.add(id);
  const active = new Set([
    replyTo?.id,
    context.taskReply.current,
    context.retry.current?.replyId,
    focusTarget?.id,
    ...optimistic
      .filter((item) => item.threadId === threadId)
      .map((item) => item.message.replyToMessageId),
    ...context.activeReplySends.current.keys(),
  ]);
  for (const candidate of confirmedTargetIds) {
    if (confirmedTargetIds.size <= 150) break;
    if (!active.has(candidate)) confirmedTargetIds.delete(candidate);
  }
  targetValidation.current = { ...targetValidation.current, confirmedTargetIds };
  context.setConfirmedReplyTargets({ threadId, epoch, ids: confirmedTargetIds });
}
