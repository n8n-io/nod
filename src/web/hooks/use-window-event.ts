import { useEffect, useEffectEvent } from 'react';

function useTargetEvent(
  target: 'window' | 'document',
  type: string,
  handler: (event: Event) => void,
  enabled: boolean,
) {
  const handle = useEffectEvent(handler);
  useEffect(() => {
    if (!enabled) return;
    const source = target === 'window' ? window : document;
    const listener = (event: Event) => handle(event);
    source.addEventListener(type, listener);
    return () => source.removeEventListener(type, listener);
  }, [target, type, enabled]);
}

export function useWindowEvent<Type extends keyof WindowEventMap>(
  type: Type,
  handler: (event: WindowEventMap[Type]) => void,
  enabled = true,
) {
  useTargetEvent('window', type, handler as (event: Event) => void, enabled);
}

export function useDocumentEvent<Type extends keyof DocumentEventMap>(
  type: Type,
  handler: (event: DocumentEventMap[Type]) => void,
  enabled = true,
) {
  useTargetEvent('document', type, handler as (event: Event) => void, enabled);
}
