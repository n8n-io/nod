import { useId, useRef } from 'react';
import { BugIcon } from '../ui/common-icons';
import { Button } from '../ui/button';
import { lazyPart } from './lazy-part';
import './feedback-discovery.css';

const FeedbackHint = lazyPart('the feedback hint', () =>
  import('./feedback-hint').then((m) => m.FeedbackHint),
);

export function FeedbackLauncher({
  onFeedback,
  onDismissDiscovery,
}: {
  onFeedback(): void;
  onDismissDiscovery?(): void;
}) {
  const launcher = useRef<HTMLButtonElement>(null);
  const description = useId();
  const shown = !!onDismissDiscovery;

  return (
    <>
      <Button
        ref={launcher}
        id="feedback-launcher"
        type="button"
        variant="ghost"
        square
        className="chat-report-button"
        aria-label="Report bug"
        title="Report bug"
        aria-describedby={shown ? description : undefined}
        data-discovery={shown || undefined}
        onClick={() => {
          launcher.current?.focus({ preventScroll: true });
          onFeedback();
        }}
      >
        <BugIcon size="nav" aria-hidden="true" />
      </Button>
      {onDismissDiscovery && (
        <FeedbackHint
          launcher={launcher}
          description={description}
          onDismiss={onDismissDiscovery}
        />
      )}
    </>
  );
}
