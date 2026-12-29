import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/api';
import { onDemand } from '../lib/module-hook';
import { PrivateEntryContext } from './private-entry-context';
import './private-entry.css';

const panelPart = onDemand(() => import('./private-entry-panel'));

export type Entry = { kind: 'payment' | 'card'; id: string; path: string; serial: number };

function privateRequest(href: string) {
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || url.username || url.password || url.hash)
    return null;
  if (url.pathname === '/vault' && url.search === '?add=card')
    return { kind: 'card' as const, id: 'new', path: '/vault?add=card' };
  if (url.search) return null;
  const payment =
    /^\/payments\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/i.exec(
      url.pathname,
    );
  return payment
    ? { kind: 'payment' as const, id: payment[1], path: `/payments/${payment[1]}` }
    : null;
}

export function PrivateEntryWorkspace({
  active = true,
  onError,
  children,
}: {
  active?: boolean;
  onError(message: string): void;
  children: React.ReactNode;
}) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [Panel, setPanel] = useState<typeof import('./private-entry-panel').PrivateEntryPanel>();
  const [narrow, setNarrow] = useState(false);
  const workspace = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | undefined>(undefined);
  const serial = useRef(0);
  const opening = useRef(false);
  const close = () => {
    setEntry(null);
    window.requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus();
      else workspace.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
    });
  };
  useEffect(() => {
    if (active) return;
    serial.current++;
    setEntry(null);
  }, [active]);
  useEffect(() => {
    const element = workspace.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([value]) => setNarrow(value.contentRect.width < 800));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const shown = active && entry;
  return (
    <PrivateEntryContext.Provider
      value={{
        open(href, element) {
          const requested = privateRequest(href);
          if (!active || !requested) return false;
          trigger.current = element;
          const id = ++serial.current;
          opening.current = true;
          void panelPart.use(
            async (module) => {
              if (id !== serial.current) return;
              opening.current = false;
              setPanel(() => module.PrivateEntryPanel);
              setEntry({ ...requested, serial: id });
            },
            (cause) => {
              if (id !== serial.current) return;
              opening.current = false;
              onError(`Could not open the private form. ${errorMessage(cause)}`);
            },
          );
          return true;
        },
      }}
    >
      <div
        ref={workspace}
        className={`private-entry-workspace${shown ? ' has-private-entry' : ''}${narrow ? ' is-narrow' : ''}`}
        onKeyDown={(event) => {
          if (!opening.current || event.defaultPrevented || event.key !== 'Escape') return;
          event.preventDefault();
          opening.current = false;
          serial.current++;
        }}
      >
        <div className="private-entry-chat" inert={Boolean(shown && narrow)}>
          {children}
        </div>
        {shown && Panel && (
          <Panel key={entry.serial} entry={entry} narrow={narrow} onClose={close} />
        )}
      </div>
    </PrivateEntryContext.Provider>
  );
}
