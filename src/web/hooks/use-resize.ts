import { useEffectEvent, useLayoutEffect, type RefObject } from 'react';

export function useResize<Target extends Element>(
  target: RefObject<Target | null>,
  measure: (element: Target) => void,
) {
  const update = useEffectEvent(measure);
  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    update(element);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => update(element));
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
}
