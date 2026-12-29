export const feedbackClient: {
  sources: EventSource[];
  lastEventAt: number | null;
  streamReconnects: number;
  savedMessages: number | null;
  pendingTurn: boolean | null;
  clockOffsetMs: number | null;
} = {
  sources: [],
  lastEventAt: null,
  streamReconnects: 0,
  savedMessages: null,
  pendingTurn: null,
  clockOffsetMs: null,
};

export function resetFeedbackClient() {
  Object.assign(feedbackClient, {
    lastEventAt: null,
    streamReconnects: 0,
    savedMessages: null,
    pendingTurn: null,
    clockOffsetMs: null,
  });
}
