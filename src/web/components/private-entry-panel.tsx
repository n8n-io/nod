import { useEffect, useRef } from 'react';
import { Button } from '../ui/button';
import { XIcon } from '../ui/core-icons';
import { lazyPart } from './lazy-part';
import type { Entry } from './private-entry';
import './private-entry-panel.css';

const NewPaymentCard = lazyPart('the card form', () =>
  import('./new-payment-card').then((m) => m.NewPaymentCard),
);
const Payment = lazyPart('the payment', () => import('../pages/payment').then((m) => m.Payment));

export function PrivateEntryPanel({
  entry,
  narrow,
  onClose,
}: {
  entry: Entry;
  narrow: boolean;
  onClose(): void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
  }, []);
  return (
    <aside
      ref={panel}
      className="private-entry-panel"
      role={narrow ? 'dialog' : undefined}
      aria-modal={narrow || undefined}
      aria-label={entry.kind === 'card' ? 'New payment card' : 'Private payment'}
      tabIndex={-1}
      data-analytics-private
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229)
          return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
        if (event.key !== 'Tab' || !narrow) return;
        const controls = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]',
          ),
        ).filter((element) => !element.hidden && element.getClientRects().length);
        const first = controls[0];
        const last = controls.at(-1);
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === panel.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <div className="private-entry-toolbar">
        <Button variant="ghost" square aria-label="Close private entry" onClick={onClose}>
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {entry.kind === 'card' ? (
        <NewPaymentCard onClose={onClose} />
      ) : (
        <Payment id={entry.id} embedded onClose={onClose} />
      )}
    </aside>
  );
}
