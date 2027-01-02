import { useEffect, useEffectEvent } from 'react';

declare global {
  interface WindowEventMap {
    'nod:bots-changed': Event;
    'nod:focus-message': CustomEvent<{ messageId: string }>;
  }
}

type Options = { when?: boolean; capture?: boolean };

function useListener(
  target: 'window' | 'document',
  type: string,
  handler: (event: Event) => void,
  { when = true, capture = false }: Options = {},
) {
  const handle = useEffectEvent(handler);
  useEffect(() => {
    if (!when) return;
    const source: EventTarget = target === 'window' ? window : document;
    const listen = (event: Event) => handle(event);
    source.addEventListener(type, listen, capture);
    return () => source.removeEventListener(type, listen, capture);
  }, [target, type, when, capture]);
}

export function useWindowEvent<Type extends keyof WindowEventMap>(
  type: Type,
  handler: (event: WindowEventMap[Type]) => void,
  options?: Options,
) {
  useListener('window', type, handler as (event: Event) => void, options);
}

export function useDocumentEvent<Type extends keyof DocumentEventMap>(
  type: Type,
  handler: (event: DocumentEventMap[Type]) => void,
  options?: Options,
) {
  useListener('document', type, handler as (event: Event) => void, options);
}
