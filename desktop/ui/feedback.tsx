import { useEffect, useRef, useState } from 'react';
import type { FeedbackReceipt, StartupFeedbackContext } from '../../src/shared/feedback';
import { feedbackLimits } from '../../src/shared/feedback';
import { Button } from '../../src/web/ui/button';
import { Dialog, DialogContent, DialogTitle } from '../../src/web/ui/dialog';
import { Checkbox } from '../../src/web/ui/checkbox';
import './feedback.css';
import { IcuTrans, useTranslation } from 'react-i18next';
import { serverText } from '../../src/web/lib/server-text';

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
  const { t } = useTranslation('common');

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
        setError(cause instanceof Error ? cause.message : t('desktop:feedback.actionFailed'));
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
        <DialogTitle>{t('desktop:feedback.title')}</DialogTitle>
        <p>{t('desktop:feedback.intro')}</p>
        {context && (
          <p>
            {t('desktop:feedback.recipient')}{' '}
            <strong>
              {context.recipient === 'n8n'
                ? t('desktop:feedback.team')
                : context.recipient || t('desktop:feedback.off')}
            </strong>
            .
          </p>
        )}
        {context?.recovery && (
          <p role="alert">
            {serverText(context.recovery.message)}{' '}
            {context.recovery.canPreserve && t('desktop:feedback.recovery')}
          </p>
        )}
        {!receipt && (
          <>
            <label htmlFor="startup-feedback-text">{t('desktop:feedback.whatHappened')}</label>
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
              {t('desktop:feedback.includeReport')}
            </label>
            <p>{t('desktop:feedback.reportDetails')}</p>
            {review?.content && (
              <>
                <label htmlFor="startup-feedback-report">
                  {t('desktop:feedback.exactAttachment')}
                </label>
                <textarea id="startup-feedback-report" rows={12} readOnly value={review.content} />
              </>
            )}
            {review && (
              <p>
                {review.content
                  ? t('desktop:feedback.checkWithReport')
                  : t('desktop:feedback.checkDescription')}{' '}
                <IcuTrans
                  i18nKey="desktop:feedback.onlySend"
                  t={t}
                  defaultTranslation="Only <0>Send report</0> sends {subject}."
                  values={{
                    subject: review.content
                      ? t('desktop:feedback.subjectThem')
                      : t('desktop:feedback.subjectIt'),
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
              ? t('desktop:feedback.sent')
              : receipt.status === 'partial'
                ? t('desktop:feedback.sentWithout')
                : receipt.status === 'rejected'
                  ? t('desktop:feedback.rejected', {
                      status: httpStatus,
                      message: receipt.message
                        ? serverText(receipt.message)
                        : t('desktop:feedback.editRetry'),
                    })
                  : t('desktop:feedback.unknown', { status: httpStatus })}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="startup-feedback-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>
            {t('desktop:feedback.close')}
          </Button>
          {(!context || context.recovery) && !busy && (
            <Button type="button" onClick={() => void run(loadContext)}>
              {context?.recovery
                ? t('desktop:feedback.retrySaved')
                : t('desktop:feedback.tryAgain')}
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
              {t('desktop:feedback.startNew')}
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
              {t('desktop:feedback.sendAgain')}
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
                    throw new Error(t('desktop:feedback.differentReport'));
                  }
                })
              }
            >
              {t('desktop:feedback.checkStatus')}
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
              {t('desktop:feedback.edit')}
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
              {t('desktop:feedback.new')}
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
              {busy ? t('desktop:feedback.preparing') : t('desktop:feedback.review')}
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
              {busy ? t('desktop:feedback.sending') : t('desktop:feedback.send')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
