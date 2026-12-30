import { useCallback } from 'react';
import { observeAnalyticsView, type AnalyticsProperties } from '../lib/analytics';

export function useAnalyticsView<
  Element extends HTMLElement,
  Event extends Parameters<typeof observeAnalyticsView>[2],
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
