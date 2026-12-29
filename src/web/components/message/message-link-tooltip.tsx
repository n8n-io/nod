import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { post } from '../../lib/api';
import { ArrowUpRightIcon } from '../../ui/common-icons';
import { PreviewCard, PreviewCardPortal, useClosePreviewCard } from '../../ui/preview-card';
import './message-link-tooltip.css';

function opened(url: string, source: 'text' | 'tooltip') {
  void post('/api/link-preview/opened', { url, source }).catch(() => undefined);
}

export function MessageExternalLink({
  preview,
  href,
  ...props
}: Omit<ComponentProps<'a'>, 'href'> & { preview: string; href: string }) {
  const close = useClosePreviewCard();
  return (
    <PreviewCard.Trigger
      {...props}
      href={href}
      payload={href}
      delay={100}
      closeDelay={250}
      onClick={() => {
        opened(href, 'text');
        close();
      }}
      render={({ children, ...triggerProps }, state) => (
        <a {...triggerProps} aria-describedby={state.open ? preview : undefined}>
          {children}
        </a>
      )}
    />
  );
}

export function MessageLinkCard({ id, children }: { id: string; children: ReactNode }) {
  const [shown, setShown] = useState<{ open: boolean; trigger: string | null }>({
    open: false,
    trigger: null,
  });
  const card = useRef<HTMLDivElement>(null);
  return (
    <PreviewCard.Root
      open={shown.open}
      triggerId={shown.trigger}
      onOpenChange={(open, details) => {
        const trigger = details.trigger?.id ?? shown.trigger;
        if (
          !open &&
          details.reason === 'escape-key' &&
          card.current?.contains(document.activeElement) &&
          trigger
        )
          document.getElementById(trigger)?.focus();
        setShown({ open, trigger });
      }}
    >
      {children}
      <PreviewCardPortal>
        {(href: string) => (
          <PreviewCard.Positioner side="top" align="start" sideOffset={6} collisionPadding={8}>
            <PreviewCard.Popup
              ref={card}
              id={id}
              data-analytics-private
              className="tooltip-surface message-link-tooltip"
              render={
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  tabIndex={-1}
                  onClick={() => opened(href, 'tooltip')}
                />
              }
            >
              <span>{href}</span>
              <ArrowUpRightIcon size="sm" />
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        )}
      </PreviewCardPortal>
    </PreviewCard.Root>
  );
}
