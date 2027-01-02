import { useEffect, useEffectEvent } from 'react';

export function useTimeout(run: () => void, delay: number | null, restart?: unknown) {
  const fire = useEffectEvent(run);
  useEffect(() => {
    if (delay === null) return;
    const timer = setTimeout(() => fire(), delay);
    return () => clearTimeout(timer);
  }, [delay, restart]);
}
