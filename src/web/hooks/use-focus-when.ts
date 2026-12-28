import { useEffect, type RefObject } from 'react';

export function useFocusWhen(target: RefObject<HTMLElement | null>, when: boolean) {
  useEffect(() => {
    if (when) target.current?.focus();
  }, [target, when]);
}
