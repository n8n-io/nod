import { useRef, useState } from 'react';
import { scheduleRunLate, type ScheduleRunPresentation } from '../../shared/presentation';
import { appPageLabel } from '../../shared/app-links';
import { describeModelFailure, modelFailureAlternative } from '../../shared/model-quota';
import { useAnalyticsView } from '../hooks/use-analytics-view';
import {
  analyticsForCurrentSession,
  captureAnalytics,
  type ScheduleNoticeKind,
} from '../lib/analytics';
import { api, errorMessage } from '../lib/api';
import { browserDateFormat, formatDateTime, formatTime, useDateFormat } from '../lib/date-format';
import { schedulesPath, uncertainScheduleMutation } from '../lib/schedule-reconciliation';
import { CheckIcon, WarningCircleIcon } from '../ui/icons';
import { ModelFailureFix, modelFailureBlocksRetry, NoticeDetails } from './model-failure';
import { Button, ButtonLink } from '../ui/button';
import './schedule-run.css';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

function lateness(run: ScheduleRunPresentation, t: TFunction<'common'>) {
  const minutes = Math.round((Date.parse(run.startedAt) - Date.parse(run.dueAt)) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours
    ? t('settings:schedules.durationHoursMinutes', { hours, minutes: minutes % 60 })
    : t('settings:schedules.durationMinutes', { minutes });
}

function skippedText(run: ScheduleRunPresentation, t: TFunction<'common'>) {
  const stopped = run.skipped.filter((skip) => skip.reason === 'stopped').length;
  const paused = run.skipped.filter((skip) => skip.reason === 'paused').length;
  const incomplete = run.skipped.filter((skip) => skip.reason === 'instruction').length;
  return [
    stopped ? t('settings:schedules.noticeSkippedStopped', { count: Math.min(stopped, 100) }) : '',
    paused ? t('settings:schedules.noticeSkippedPaused', { count: Math.min(paused, 100) }) : '',
    incomplete
      ? t('settings:schedules.noticeSkippedIncomplete', { count: Math.min(incomplete, 100) })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function firstSentence(text: string) {
  const sentence = text.trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return sentence.length > 200 ? '' : /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function noticeKind(run: ScheduleRunPresentation): ScheduleNoticeKind {
  if (run.outcome === 'ran') return scheduleRunLate(run) ? 'ran_late' : 'ran_after_skips';
  return run.link === 'models'
    ? 'failed_model'
    : run.link === 'usage'
      ? 'failed_usage'
      : run.code && run.code !== 'owner_instruction_unavailable'
        ? 'failed_offline'
        : 'failed_other';
}

function RunNow({ run, onStarted }: { run: ScheduleRunPresentation; onStarted: () => void }) {
  const { t } = useTranslation('common');

  const [state, setState] = useState<'idle' | 'busy'>('idle');
  const [error, setError] = useState('');
  const pending = useRef<{ requestId: string; expectedRevision: number } | null>(null);
  async function start() {
    setState('busy');
    setError('');
    const input = (pending.current ??= {
      requestId: crypto.randomUUID(),
      expectedRevision: run.revision,
    });
    const capture = analyticsForCurrentSession();
    try {
      await api(`${schedulesPath}/${encodeURIComponent(run.scheduleId)}/run`, {
        method: 'POST',
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(45_000),
      });
      pending.current = null;
      capture('schedule_notice_action', { kind: noticeKind(run), action: 'run_now' });
      onStarted();
    } catch (cause) {
      const uncertain = uncertainScheduleMutation(cause);
      if (!uncertain) pending.current = null;
      setError(
        uncertain
          ? t('settings:schedules.runNoticeUnconfirmed', { error: errorMessage(cause) })
          : errorMessage(cause),
      );
      setState('idle');
    }
  }
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={state === 'busy'}
        onClick={() => void start()}
      >
        {state === 'busy' ? t('settings:schedules.starting') : t('settings:schedules.runNow')}
      </Button>
      {error && (
        <p className="schedule-start-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function ScheduleRunTrack({ run }: { run: ScheduleRunPresentation }) {
  const { t } = useTranslation('common');

  const format = useDateFormat();
  const zoned = browserDateFormat(format, run.timeZone);
  const [restarted, setRestarted] = useState(false);
  const kind = noticeKind(run);
  const root = useAnalyticsView<HTMLElement, 'schedule_notice_viewed'>(
    'schedule_notice_viewed',
    { kind },
    `${run.scheduleId}:${run.dueAt}`,
  );
  const followed = (action: 'models' | 'usage' | 'server') => () =>
    captureAnalytics('schedule_notice_action', { kind, action });
  const failed = run.outcome === 'failed';
  const late = scheduleRunLate(run);
  const day = (value: string | number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zoned.timeZone }).format(new Date(value));
  const time = (value: string) =>
    day(value) === day(Date.now())
      ? formatTime(value, zoned)
      : formatDateTime(value, zoned, { weekday: true });
  const skipped = skippedText(run, t);
  const settled = !failed || restarted;
  const modelFailure =
    failed && run.link === 'models' && run.reason
      ? describeModelFailure(run.reason, (key, params) => t(key, params ?? {}))
      : undefined;
  const reason = !failed
    ? ''
    : modelFailure
      ? modelFailure.sentence
      : run.link === 'models'
        ? t('settings:schedules.noticeModelFailed')
        : firstSentence(run.reason ?? '') || t('settings:schedules.noticeUnknown');
  const alternative = modelFailure
    ? modelFailureAlternative(run.reason ?? '', (key, params) => t(key, params ?? {}))
    : undefined;
  const stated = run.reason?.trim().replace(/(?<![.!?])$/, '.');
  const needsInstruction = run.code === 'owner_instruction_unavailable';
  const details = modelFailure
    ? modelFailure.details
    : [stated !== reason ? run.reason : '', needsInstruction ? '' : run.code]
        .filter(Boolean)
        .join(' · ');
  const blocked = run.link === 'usage' || needsInstruction || modelFailureBlocksRetry(modelFailure);
  const headline = failed
    ? run.acted
      ? t('settings:schedules.noticeFailedActedTitle', {
          title: run.title,
          when: time(run.startedAt),
        })
      : t('settings:schedules.noticeFailedTitle', { title: run.title, when: time(run.dueAt) })
    : late
      ? t('settings:schedules.noticeRanLateTitle', { title: run.title })
      : t('settings:schedules.noticeRanAfterSkipsTitle', { title: run.title });
  return (
    <section
      ref={root}
      className="chat-notice"
      data-tone={settled ? 'done' : 'error'}
      aria-label={headline}
    >
      <header className="chat-notice-header">
        {settled ? (
          <CheckIcon className="chat-notice-icon" aria-hidden="true" />
        ) : (
          <WarningCircleIcon className="chat-notice-icon" aria-hidden="true" />
        )}
        <span className="chat-notice-title">{headline}</span>
      </header>
      {failed ? (
        <p className="chat-notice-text">
          {reason}
          {needsInstruction && ` ${t('settings:schedules.noticeReviewInstruction')}`}
          {alternative ? ` ${alternative}` : ''}
          {run.acted && ` ${t('settings:schedules.noticeOutsideAction')}`}
          {late ? ` ${t('settings:schedules.noticeTriedAt', { when: time(run.startedAt) })}` : ''}
        </p>
      ) : (
        late && (
          <p className="chat-notice-text">
            {t('settings:schedules.noticeLateDetail', {
              due: time(run.dueAt),
              started: time(run.startedAt),
              late: lateness(run, t),
            })}
          </p>
        )
      )}
      {skipped && <p className="chat-notice-text chat-notice-quiet">{skipped}</p>}
      {settled ? (
        <p className="chat-notice-text chat-notice-quiet" role="status">
          {restarted ? `${t('settings:schedules.noticeStartedNow')} ` : ''}
          {t('settings:schedules.noticeNoAction')}
        </p>
      ) : (
        <div className="chat-notice-actions">
          {modelFailure && <ModelFailureFix failure={modelFailure} onFollow={followed('models')} />}
          {run.link === 'usage' && (
            <ButtonLink href="/usage" onClick={followed('usage')}>
              {t('settings:schedules.raiseLimit')}
            </ButtonLink>
          )}
          {!blocked && !run.acted && <RunNow run={run} onStarted={() => setRestarted(true)} />}
          {run.link === 'server' && (
            <a
              className="chat-notice-link"
              href="https://nod.n8n.io/docs/deploy/self-host/"
              target="_blank"
              rel="noreferrer"
              onClick={followed('server')}
            >
              {t('settings:schedules.sleepDocLink')}
            </a>
          )}
          {run.link === 'models' && !blocked && (
            <a className="chat-notice-link" href="/settings/models" onClick={followed('models')}>
              {appPageLabel('/settings/models', (key, params) => t(key, params ?? {}))}
            </a>
          )}
        </div>
      )}
      {failed && !settled && details && <NoticeDetails>{details}</NoticeDetails>}
    </section>
  );
}
