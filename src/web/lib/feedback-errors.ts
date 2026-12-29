import { resetFeedbackClient } from './feedback-client';

type FeedbackError = {
  at: number;
  type: 'render' | 'error' | 'rejection';
  message: string;
  stack?: string;
  count: number;
};

export const feedbackErrors: FeedbackError[] = [];
let owner: string | null = null;
let lastOwner: string | null = null;
let switchedOwner = false;
const bounded = (text: string) =>
  text.length <= 8192 ? text : '[error detail omitted: content limit]';

export function setFeedbackErrorOwner(id: string | null) {
  if (owner === id) return;
  if (id !== null) {
    if (lastOwner !== null && lastOwner !== id) switchedOwner = true;
    lastOwner = id;
  }
  owner = id;
  feedbackErrors.length = 0;
  resetFeedbackClient();
}

export function recordFeedbackError(type: FeedbackError['type'], error: unknown) {
  if (!owner || switchedOwner) return;
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';
  const last = feedbackErrors.at(-1);
  if (
    last &&
    last.type === type &&
    last.message === bounded(message) &&
    Date.now() - last.at <= 1_800_000
  ) {
    last.at = Date.now();
    last.count++;
    return;
  }
  feedbackErrors.push({
    at: Date.now(),
    type,
    count: 1,
    message: bounded(message),
    ...(error instanceof Error && error.stack ? { stack: bounded(error.stack) } : {}),
  });
  if (feedbackErrors.length > 10) feedbackErrors.shift();
}

export function feedbackErrorsAvailable() {
  return owner !== null && !switchedOwner;
}
