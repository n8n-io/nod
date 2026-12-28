import { useEffect, type RefObject } from 'react';

export function useFocusWhen(
  target: RefObject<HTMLElement | null>,
  when: boolean,
  preventScroll = false,
) {
  useEffect(() => {
    if (when) target.current?.focus({ preventScroll });
  }, [target, when, preventScroll]);
}
