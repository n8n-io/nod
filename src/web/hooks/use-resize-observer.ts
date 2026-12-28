import { useEffect, useEffectEvent, type RefObject } from 'react';

export function useResizeObserver(
  target: RefObject<Element | null>,
  onResize: (entry: ResizeObserverEntry) => void,
  key?: unknown,
) {
  const resized = useEffectEvent(onResize);
  useEffect(() => {
    const element = target.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resized(entry);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target, key]);
}
