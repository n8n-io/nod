import { useCallback } from 'react';
import type { AnalyticsProperties } from '../lib/analytics';
import { observeAnalyticsView } from '../lib/analytics-views';

export function useAnalyticsView<
  Element extends HTMLElement,
  Event extends
    | 'presentation_viewed'
    | 'artifact_viewed'
    | 'answer_choices_viewed'
    | 'schedule_notice_viewed'
    | 'sleep_notice_viewed',
>(event: Event, properties: AnalyticsProperties<Event>, key: string, enabled = true) {
  const serialized = JSON.stringify(properties);
  return useCallback(
    (element: Element | null) => {
      if (!enabled || !element) return;
      return observeAnalyticsView(element, key, event, JSON.parse(serialized));
    },
    [enabled, event, key, serialized],
  );
}
