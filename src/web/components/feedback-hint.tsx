import { useId, useRef, type RefObject } from 'react';
import { XIcon } from '../ui/core-icons';
import { Popover } from '../ui/popover';
import { BrandMark } from './brand';
import './feedback-hint.css';

export function FeedbackHint({
  launcher,
  description,
  onDismiss,
}: {
  launcher: RefObject<HTMLButtonElement | null>;
  description: string;
  onDismiss(): void;
}) {
  const hint = useRef<HTMLDivElement>(null);
  const title = useId();
  return (
    <Popover.Root
      open
      onOpenChange={(open, details) => {
        details.cancel();
        details.allowPropagation();
        if (open || details.reason !== 'escape-key' || details.event.defaultPrevented) return;
        const active = document.activeElement;
        if (!hint.current?.contains(active) && active !== launcher.current) return;
        if (document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return;
        if (hint.current?.contains(active)) launcher.current?.focus({ preventScroll: true });
        onDismiss();
      }}
    >
      <Popover.Portal container={document.getElementById('root') ?? undefined}>
        <Popover.Positioner
          className="feedback-discovery-positioner"
          anchor={launcher}
          align="end"
          sideOffset={6}
          collisionPadding={12}
          arrowPadding={11}
        >
          <Popover.Popup
            ref={hint}
            render={<aside />}
            role="complementary"
            aria-labelledby={title}
            className="feedback-discovery-hint"
            initialFocus={false}
            finalFocus={false}
          >
            <Popover.Arrow className="feedback-discovery-arrow" />
            <div className="feedback-discovery-heading">
              <BrandMark small />
              <h2 id={title}>Help shape Nod</h2>
            </div>
            <p id={description}>
              Tell us what’s working, what went wrong, or what you’d like to see. We read every
              message.
            </p>
            <button
              type="button"
              className="feedback-discovery-dismiss"
              aria-label="Dismiss feedback hint"
              onClick={() => {
                onDismiss();
                launcher.current?.focus({ preventScroll: true });
              }}
            >
              <XIcon size="sm" aria-hidden="true" />
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
