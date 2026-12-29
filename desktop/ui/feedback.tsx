import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FeedbackReceipt, StartupFeedbackContext } from '../../src/shared/feedback';
import { feedbackLimits } from '../../src/shared/feedback';
import { Button } from '../../src/web/ui/button';
import { Checkbox } from '../../src/web/ui/checkbox';
import { XIcon } from '../../src/web/ui/icons';
import './feedback.css';

export type StartupFeedbackDesktop = {
  openStartupFeedback(): Promise<void>;
  closeStartupFeedback(): Promise<void>;
  startupFeedback(action: string, input?: unknown): Promise<unknown>;
  onStartupFeedback(listener: () => void): (() => void) | undefined;
};

type Review = {
  reviewId: string;
  feedback: string;
  content: string | null;
  recipient: string | null;
};
type Context = StartupFeedbackContext;

export function StartupFeedback({
  desktop,
  onClose,
}: {
  desktop: StartupFeedbackDesktop;
  onClose(): void;
}) {
  const [context, setContext] = useState<Context>();
  const [feedback, setFeedback] = useState('');
  const [includeReport, setIncludeReport] = useState(true);
  const [review, setReview] = useState<Review>();
  const [receipt, setReceipt] = useState<FeedbackReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const active = useRef(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const dismiss = useRef(() => {});
  const pressedOutside = useRef(false);
  const httpStatus = receipt?.httpStatus ? ` (HTTP ${receipt.httpStatus})` : '';

  useEffect(() => {
    void run(loadContext);
    return () => {
      active.current = false;
    };
  }, []);

  async function loadContext() {
    const value = (await desktop.startupFeedback('context')) as Context;
    if (active.current) {
      setContext(value);
      setReceipt(value.pending);
      setReview(undefined);
    }
  }

  async function reconcileAttempt(id: string) {
    const value = (await desktop.startupFeedback('context')) as Context;
    if (!active.current) return false;
    setContext(value);
    if (value.notSentSubmissionId === id) {
      setReceipt(null);
      setReview(undefined);
      return true;
    }
    if (value.pending?.submissionId === id) {
      setReceipt(value.pending);
      return true;
    }
    return false;
  }

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : 'The report action failed.');
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  const close = () => {
    if (pending.current) return;
    void run(async () => {
      await desktop.closeStartupFeedback();
      onClose();
    });
  };

  dismiss.current = close;
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    closeButton.current!.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) dismiss.current();
      if (event.key !== 'Tab') return;
      const stops = [
        ...element.querySelectorAll<HTMLElement>(
          'button:enabled, textarea:enabled, span[tabindex="0"]',
        ),
      ];
      if (document.activeElement !== stops.at(event.shiftKey ? 0 : -1)) return;
      event.preventDefault();
      stops.at(event.shiftKey ? -1 : 0)?.focus();
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      element.close();
    };
  }, []);
  const focused = document.activeElement;
  useLayoutEffect(() => {
    if (focused?.isConnected === false && !dialog.current!.contains(document.activeElement))
      content.current!.focus();
  });

  return (
    <dialog
      {...{ closedby: 'none' }}
      ref={dialog}
      className="startup-feedback-dialog dialog-overlay"
      aria-labelledby="startup-feedback-title"
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (pressedOutside.current && event.target === event.currentTarget) close();
      }}
    >
      <div ref={content} className="startup-feedback dialog-content" tabIndex={-1} aria-busy={busy}>
        <h2 id="startup-feedback-title">Report a bug</h2>
        <p>You can review the report before sending it, even if chat isn’t responding.</p>
        {context && (
          <p>
            Recipient:{' '}
            <strong>
              {context.recipient === 'n8n'
                ? 'The Nod team at n8n'
                : context.recipient || 'Reports are turned off'}
            </strong>
            .
          </p>
        )}
        {context?.recovery && (
          <p role="alert">
            {context.recovery.message}{' '}
            {context.recovery.canPreserve &&
              'The previous report may already have been sent. Starting a new report can create a duplicate. Nod will first keep a local copy of the unreadable saved status.'}
          </p>
        )}
        {!receipt && (
          <>
            <label htmlFor="startup-feedback-text">What happened?</label>
            <textarea
              id="startup-feedback-text"
              rows={4}
              maxLength={feedbackLimits.text}
              value={feedback}
              disabled={busy}
              onChange={(event) => {
                setFeedback(event.target.value);
                setReview(undefined);
              }}
            />
            <label className="startup-feedback-choice">
              <Checkbox
                checked={includeReport}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setIncludeReport(checked);
                  setReview(undefined);
                }}
              />
              Include startup report
            </label>
            <p>
              The startup report includes technical states, counts and error codes. It omits log
              text and personal details. Review it before sending. Chat and app content are not
              collected.
            </p>
            {review?.content && (
              <>
                <label htmlFor="startup-feedback-report">Exact report attachment</label>
                <textarea id="startup-feedback-report" rows={12} readOnly value={review.content} />
              </>
            )}
            {review && (
              <p>
                {review.content
                  ? 'Check your description and the report.'
                  : 'Check your description.'}{' '}
                Only <strong>Send report</strong> sends {review.content ? 'them' : 'it'}.
              </p>
            )}
          </>
        )}
        {receipt && (
          <p role="status">
            {receipt.status === 'submitted'
              ? 'Your report was sent.'
              : receipt.status === 'partial'
                ? 'Sent without the diagnostic report.'
                : receipt.status === 'rejected'
                  ? `The collector rejected the report${httpStatus}. ${receipt.message || 'You can edit it and try again.'}`
                  : `The send result is unknown${httpStatus}. Check its status before sending another report.`}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="startup-feedback-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>
            Close
          </Button>
          {(!context || context.recovery) && !busy && (
            <Button type="button" onClick={() => void run(loadContext)}>
              {context?.recovery ? 'Retry saved status' : 'Try again'}
            </Button>
          )}
          {context?.recovery?.canPreserve && (
            <Button
              type="button"
              disabled={busy || !context.enabled}
              onClick={() =>
                void run(async () => {
                  await desktop.startupFeedback('recover', { confirm: true });
                  await loadContext();
                })
              }
            >
              Start a new report
            </Button>
          )}
          {receipt?.status === 'partial' && receipt.canRetryAttachments && (
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const id = receipt.submissionId;
                  setReceipt({ ...receipt, status: 'unknown', canRetryAttachments: false });
                  try {
                    const value = (await desktop.startupFeedback('repair', id)) as FeedbackReceipt;
                    if (active.current) setReceipt(value);
                  } catch (cause) {
                    try {
                      await reconcileAttempt(id);
                    } catch {}
                    throw cause;
                  }
                })
              }
            >
              Send the report again
            </Button>
          )}
          {(receipt?.status === 'unknown' || receipt?.status === 'partial') && (
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const id = receipt.submissionId;
                  const value = (await desktop.startupFeedback('status')) as FeedbackReceipt;
                  if (value?.submissionId === id) {
                    if (active.current) setReceipt(value);
                  } else if (!(await reconcileAttempt(id))) {
                    throw new Error(
                      'The saved status belongs to a different report. This report is still unknown.',
                    );
                  }
                })
              }
            >
              Check status
            </Button>
          )}
          {receipt?.status === 'rejected' && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setReceipt(null);
                setReview(undefined);
              }}
            >
              Edit report
            </Button>
          )}
          {(receipt?.status === 'submitted' || receipt?.status === 'partial') && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setReceipt(null);
                setReview(undefined);
                setFeedback('');
              }}
            >
              New report
            </Button>
          )}
          {!receipt && !review && (
            <Button
              type="button"
              disabled={busy || !context?.enabled || Boolean(context.recovery) || !feedback.trim()}
              onClick={() =>
                void run(async () => {
                  const value = (await desktop.startupFeedback('review', {
                    feedback,
                    includeReport,
                  })) as Review;
                  if (active.current) setReview(value);
                })
              }
            >
              {busy ? 'Preparing…' : 'Review'}
            </Button>
          )}
          {!receipt && review && (
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const id = review.reviewId;
                  try {
                    const value = (await desktop.startupFeedback('send', id)) as FeedbackReceipt;
                    if (active.current) setReceipt(value);
                  } catch (cause) {
                    if (active.current) setReceipt({ submissionId: id, status: 'unknown' });
                    try {
                      await reconcileAttempt(id);
                    } catch {}
                    throw cause;
                  }
                })
              }
            >
              {busy ? 'Sending…' : 'Send report'}
            </Button>
          )}
        </div>
        <Button
          ref={closeButton}
          variant="ghost"
          square
          className="dialog-close"
          aria-label="Close"
          onClick={close}
        >
          <XIcon />
        </Button>
      </div>
    </dialog>
  );
}
