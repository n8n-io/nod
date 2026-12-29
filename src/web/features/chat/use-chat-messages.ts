import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { AppState, Message } from '../../../shared/contracts';
import type { Bot } from '../../lib/bots';
import type { ImagePreview } from '../../components/attachment-images';
import { errorMessage, post } from '../../lib/api';
import { analyticsForCurrentSession } from '../../lib/analytics';

export function useChatSendQueue({
  optimistic,
  threadId,
  threadRef,
  chat,
  refresh,
  setError,
}: {
  optimistic: Array<{ threadId: string; message: Message; audio?: ImagePreview }>;
  threadId: string;
  threadRef: { current: string };
  chat: Bot | undefined;
  refresh(): Promise<void>;
  setError: Dispatch<SetStateAction<string>>;
}) {
  const [sending, setSending] = useState(false);
  const audioPreviews = useRef(new Map<string, string>());
  const [stopping, setStopping] = useState(false);
  const sendQueue = useRef(Promise.resolve(true));
  const sendCount = useRef(0);
  const pendingSends = useRef(0);
  const outstandingSends = useRef(0);
  const activeReplySends = useRef(new Map<string, Set<{ retired: boolean }>>());
  useEffect(() => {
    const retained = new Set(
      optimistic.flatMap((item) =>
        item.threadId === threadId && item.audio ? [item.audio.url] : [],
      ),
    );
    for (const [id, url] of audioPreviews.current) {
      if (retained.has(url)) continue;
      URL.revokeObjectURL(url);
      audioPreviews.current.delete(id);
    }
  }, [optimistic, threadId]);
  useEffect(
    () => () => {
      for (const url of audioPreviews.current.values()) URL.revokeObjectURL(url);
      audioPreviews.current.clear();
    },
    [],
  );
  async function stop() {
    if (stopping) return;
    const captureAnalytics = analyticsForCurrentSession();
    const stoppedThread = threadId;
    setStopping(true);
    setError('');
    try {
      await post('/api/thread/stop', chat ? { botId: chat.id } : undefined);
      captureAnalytics('chat_stop_requested');
      await refresh();
    } catch (cause) {
      if (threadRef.current === stoppedThread) setError(errorMessage(cause));
      captureAnalytics('ui_error', { area: 'chat', action: 'stop' });
    } finally {
      if (threadRef.current === stoppedThread) setStopping(false);
    }
  }
  return {
    sending,
    setSending,
    audioPreviews,
    stopping,
    setStopping,
    sendQueue,
    sendCount,
    pendingSends,
    outstandingSends,
    activeReplySends,
    stop,
  };
}

export function useChatMessages<Anchor>({
  state,
  latestScrollUpdate,
}: {
  state: AppState;
  latestScrollUpdate: { current: () => void };
}) {
  const threadId = state.threadId;
  const [optimistic, setOptimistic] = useState<
    Array<{ threadId: string; message: Message; audio?: ImagePreview }>
  >([]);
  const historyVersion = useRef(0);
  const [historyPage, setHistoryPage] = useState<{
    threadId: string;
    epoch: number;
    messages: Message[];
    hasMore?: boolean;
  }>({
    threadId,
    epoch: 0,
    messages: [],
  });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const historyRequest = useRef<{
    version: number;
    cursor: string;
    controller: AbortController;
  } | null>(null);
  const historyReload = useRef<{ epoch: number; controller: AbortController } | null>(null);
  const historyCursor = useRef<string | null>(null);
  const historyAnchor = useRef<Anchor | null>(null);
  useEffect(() => {
    const ids = new Set(state.messages.map((message) => message.id));
    setOptimistic((current) => {
      const next = current.filter(
        (item) => item.threadId === threadId && !ids.has(item.message.id),
      );
      return next.length === current.length ? current : next;
    });
  }, [state.messages, threadId, setOptimistic]);
  function cancelHistory() {
    const request = historyRequest.current;
    if (!request) return;
    request.controller.abort();
    historyRequest.current = null;
    if (historyCursor.current === request.cursor) historyCursor.current = null;
    historyAnchor.current = null;
    setLoadingHistory(false);
  }
  useEffect(() => {
    const changed = () => {
      if (document.visibilityState !== 'visible') cancelHistory();
      else latestScrollUpdate.current();
    };
    document.addEventListener('visibilitychange', changed);
    return () => {
      document.removeEventListener('visibilitychange', changed);
      historyRequest.current?.controller.abort();
      historyRequest.current = null;
    };
  }, [latestScrollUpdate, historyRequest]);
  return {
    optimistic,
    setOptimistic,
    historyVersion,
    historyPage,
    setHistoryPage,
    loadingHistory,
    setLoadingHistory,
    historyError,
    setHistoryError,
    historyRequest,
    historyReload,
    historyCursor,
    historyAnchor,
    cancelHistory,
  };
}
