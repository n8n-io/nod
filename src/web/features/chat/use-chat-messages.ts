import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Message } from '../../../shared/contracts';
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
