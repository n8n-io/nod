import { useEffect, useEffectEvent, type RefObject } from 'react';

export function useFocusWhen(
  target: RefObject<HTMLElement | null> | (() => HTMLElement | null | undefined),
  when: boolean,
  preventScroll = false,
  key?: unknown,
) {
  const find = useEffectEvent(() => (typeof target === 'function' ? target() : target.current));
  useEffect(() => {
    if (when) find()?.focus({ preventScroll });
  }, [when, preventScroll, key]);
}
