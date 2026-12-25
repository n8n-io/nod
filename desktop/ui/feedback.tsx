import { useEffect, useRef, useState } from 'react';
import { IcuTrans, useTranslation } from 'react-i18next';
import type { FeedbackReceipt, StartupFeedbackContext } from '../../src/shared/feedback';
import { feedbackLimits } from '../../src/shared/feedback';
import { serverText } from '../../src/web/lib/server-text';
import { Button, Dialog, DialogContent, DialogTitle } from '../../src/web/ui/ui';
import { Checkbox } from '../../src/web/ui/check-controls';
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
  const { t } = useTranslation('desktop');
  const [context, setContext] = useState<Context>();
  const [feedback, setFeedback] = useState('');
  const [includeReport, setIncludeReport] = useState(true);
  const [review, setReview] = useState<Review>();
  const [receipt, setReceipt] = useState<FeedbackReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const active = useRef(true);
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
        setError(serverText(cause instanceof Error ? cause.message : t('feedback.actionFailed')));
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

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="startup-feedback" aria-busy={busy}>
        <DialogTitle>{t('feedback.title')}</DialogTitle>
        <p>{t('feedback.intro')}</p>
        {context && (
          <p>
            {t('feedback.recipient')}{' '}
            <strong>
              {context.recipient === 'n8n'
                ? t('feedback.team')
                : context.recipient || t('feedback.off')}
            </strong>
            .
          </p>
        )}
        {context?.recovery && (
          <p role="alert">
            {serverText(context.recovery.message)}{' '}
            {context.recovery.canPreserve && t('feedback.recovery')}
          </p>
        )}
        {!receipt && (
          <>
            <label htmlFor="startup-feedback-text">{t('feedback.whatHappened')}</label>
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
              {t('feedback.includeReport')}
            </label>
            <p>{t('feedback.reportDetails')}</p>
            {review?.content && (
              <>
                <label htmlFor="startup-feedback-report">{t('feedback.exactAttachment')}</label>
                <textarea id="startup-feedback-report" rows={12} readOnly value={review.content} />
              </>
            )}
            {review && (
              <p>
                {review.content ? t('feedback.checkWithReport') : t('feedback.checkDescription')}{' '}
                <IcuTrans
                  i18nKey="feedback.onlySend"
                  t={t}
                  defaultTranslation="Only <0>Send report</0> sends {subject}."
                  values={{
                    subject: review.content ? t('feedback.subjectThem') : t('feedback.subjectIt'),
                  }}
                  content={[{ type: 'strong' }]}
                />
              </p>
            )}
          </>
        )}
        {receipt && (
          <p role="status">
            {receipt.status === 'submitted'
              ? t('feedback.sent')
              : receipt.status === 'partial'
                ? t('feedback.sentWithout')
                : receipt.status === 'rejected'
                  ? t('feedback.rejected', {
                      status: httpStatus,
                      message: receipt.message
                        ? serverText(receipt.message)
                        : t('feedback.editRetry'),
                    })
                  : t('feedback.unknown', { status: httpStatus })}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="startup-feedback-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {t('feedback.close')}
          </Button>
          {(!context || context.recovery) && !busy && (
            <Button type="button" onClick={() => void run(loadContext)}>
              {context?.recovery ? t('feedback.retrySaved') : t('feedback.tryAgain')}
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
              {t('feedback.startNew')}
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
              {t('feedback.sendAgain')}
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
                    throw new Error(t('feedback.differentReport'));
                  }
                })
              }
            >
              {t('feedback.checkStatus')}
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
              {t('feedback.edit')}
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
              {t('feedback.new')}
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
              {busy ? t('feedback.preparing') : t('feedback.review')}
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
              {busy ? t('feedback.sending') : t('feedback.send')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
