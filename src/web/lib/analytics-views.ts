import { analyticsForCurrentSession, analyticsState as state, captureEvent } from './analytics';
import type { AnalyticsEvents } from './analytics';
import { requestAccountVersion } from './api';

export function appConnectionAnalytics(
  entry: AnalyticsEvents['app_connection_completed']['entry'],
) {
  const capture = analyticsForCurrentSession();
  let reported = false;
  const complete = () => {
    if (reported) return;
    reported = true;
    capture('app_connection_completed', { entry });
  };
  return { complete, transfer: (id: string) => state.connections.set(id, complete) };
}

export function takeAppConnectionAnalytics(id: string) {
  const complete = state.connections.get(id);
  state.connections.delete(id);
  return complete;
}

export function observeAnalyticsView<
  Event extends
    | 'presentation_viewed'
    | 'artifact_viewed'
    | 'answer_choices_viewed'
    | 'phone_offer_viewed'
    | 'schedule_notice_viewed'
    | 'sleep_notice_viewed',
>(element: HTMLElement, key: string, event: Event, properties: AnalyticsEvents[Event]) {
  const account = requestAccountVersion();
  let intersecting = false;
  let disposed = false;
  const capture = () => {
    if (
      disposed ||
      !intersecting ||
      !state.configuration?.enabled ||
      account !== requestAccountVersion() ||
      document.visibilityState !== 'visible' ||
      !element.isConnected ||
      element.closest('[hidden]')
    )
      return;
    const identity = `${event}:${key}:${JSON.stringify(properties)}`;
    if (state.viewed.has(identity)) return;
    state.viewed.add(identity);
    captureEvent(event, properties);
  };
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
          for (const entry of entries)
            if (entry.target === element) intersecting = entry.isIntersecting;
          capture();
        });
  observer?.observe(element);
  document.addEventListener('visibilitychange', capture);
  state.viewListeners.add(capture);
  return () => {
    disposed = true;
    observer?.disconnect();
    document.removeEventListener('visibilitychange', capture);
    state.viewListeners.delete(capture);
  };
}
