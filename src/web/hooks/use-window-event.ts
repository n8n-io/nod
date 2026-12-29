import { useEffect, useEffectEvent } from 'react';

type ListenerOptions = { capture?: boolean; passive?: boolean };

function useTargetEvent(
  target: 'window' | 'document',
  type: string,
  handler: (event: Event) => void,
  enabled: boolean,
  options?: ListenerOptions,
) {
  const handle = useEffectEvent(handler);
  const capture = options?.capture;
  const passive = options?.passive;
  useEffect(() => {
    if (!enabled) return;
    const source = target === 'window' ? window : document;
    const listener = (event: Event) => handle(event);
    const settings =
      capture === undefined && passive === undefined ? undefined : { capture, passive };
    source.addEventListener(type, listener, settings);
    return () => source.removeEventListener(type, listener, settings);
  }, [target, type, enabled, capture, passive]);
}

export function useWindowEvent<Type extends keyof WindowEventMap>(
  type: Type,
  handler: (event: WindowEventMap[Type]) => void,
  enabled = true,
  options?: ListenerOptions,
) {
  useTargetEvent('window', type, handler as (event: Event) => void, enabled, options);
}

export function useDocumentEvent<Type extends keyof DocumentEventMap>(
  type: Type,
  handler: (event: DocumentEventMap[Type]) => void,
  enabled = true,
  options?: ListenerOptions,
) {
  useTargetEvent('document', type, handler as (event: Event) => void, enabled, options);
}
