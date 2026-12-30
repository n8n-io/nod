import { useEffect, useState, type RefObject } from 'react';

export function useVisible(
  target: RefObject<Element | null>,
  { rootMargin, once = false }: { rootMargin: string; once?: boolean },
) {
  const [visible, setVisible] = useState(false);
  const settled = once && visible;
  useEffect(() => {
    if (settled || !target.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const shown = entries.some((entry) => entry.isIntersecting);
        if (shown || !once) setVisible(shown);
      },
      { rootMargin },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [target, rootMargin, once, settled]);
  return visible;
}
