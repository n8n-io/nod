import { botIdOf } from '../../shared/app-links';
import { createFeedbackActivity } from '../../shared/feedback-activity';
import { feedbackActivity } from './feedback-activity';
import { feedbackClient } from './feedback-client';
import { feedbackErrors } from './feedback-errors';

export { feedbackErrorsAvailable } from './feedback-errors';

export function feedbackActivitySnapshot() {
  const activity = createFeedbackActivity('app');
  for (const { at, event, properties } of feedbackActivity.entries)
    activity.record(event, properties, at);
  return activity.snapshot();
}

export function feedbackErrorsSnapshot() {
  const now = Date.now();
  return feedbackErrors
    .filter((entry) => now - entry.at <= 1_800_000)
    .map(({ at, count, message, ...entry }) => ({
      ...entry,
      message: count > 1 ? `${message.slice(0, 8170)} (x${count})` : message,
      ageMs: now - at,
    }));
}

const count = (value: number, max = 1_000_000) =>
  Math.min(max, Math.max(0, Math.round(value) || 0));
const age = (value: number) => count(value, 31_536_000_000);

export function feedbackClientState() {
  const { lastEventAt, savedMessages, clockOffsetMs } = feedbackClient;
  const source = feedbackClient.sources.at(-1);
  const locale = navigator.language;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const path = window.location.pathname;
  const chat = path === '/' ? 'main' : (botIdOf(path) ?? null);
  return {
    online: navigator.onLine,
    visibility: document.visibilityState === 'visible' ? 'visible' : 'hidden',
    stream: source ? (['connecting', 'open', 'closed'][source.readyState] ?? 'unknown') : 'unknown',
    lastEventAgeMs: lastEventAt === null ? null : age(Date.now() - lastEventAt),
    streamReconnects: count(feedbackClient.streamReconnects),
    savedMessages: savedMessages === null ? null : count(savedMessages),
    renderedMessages: count(document.querySelectorAll('[data-message-id]').length),
    pendingTurn: feedbackClient.pendingTurn,
    viewport: { width: count(window.innerWidth), height: count(window.innerHeight) },
    ...(/^[A-Za-z0-9-]{1,35}$/.test(locale) ? { locale } : {}),
    ...(/^[A-Za-z0-9_+/-]{1,64}$/.test(timeZone) ? { timeZone } : {}),
    clockOffsetMs:
      clockOffsetMs === null ? null : Math.min(1e12, Math.max(-1e12, Math.round(clockOffsetMs))),
    uptimeMs: age(performance.now()),
    chat,
  };
}
