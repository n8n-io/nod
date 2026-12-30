import { Fragment, useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import {
  CaretDownIcon,
  CaretRightIcon,
  CircleNotchIcon,
  ChatCircleIcon,
  PlayIcon,
} from '../ui/icons';
import type {
  Activity,
  ChannelBlockReason,
  Schedule,
  ScheduleHistory,
  ScheduleRun,
} from '../../shared/contracts';
import { StatusIcon, statusLabel } from '../components/turn-status';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage, requestAccountVersion } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { schedulesPath, uncertainScheduleMutation } from '../lib/schedule-reconciliation';
import { scheduleDate, scheduleLabel } from '../lib/schedules';
import { useDateFormat } from '../lib/date-format';
import { DeletePlan } from '../components/delete-plan';
import { LiveLine } from '../components/live-line';
import { describeModelFailure } from '../../shared/model-quota';
import { ModelFailureInline } from '../components/model-failure';
import { MessageText } from '../components/message';
import { PauseSwitch, ScheduleEditor, useDirectChange } from '../components/plan-controls';
import { Button } from '../ui/button';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { money } from '../lib/money';
import { ScheduleCost, ScheduleModel } from '../components/model-choices';
import './tasks.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';
import type { TFunction } from 'i18next';

const focusMessage = (messageId: string) =>
  window.dispatchEvent(new CustomEvent('nod:focus-message', { detail: { messageId } }));

export function scheduleAskText(
  schedule: Schedule,
  date: (value: string) => string,
  label: string,
) {
  return i18n.t('settings:schedules.adjustPrompt', {
    title: JSON.stringify(schedule.title),
    when: schedule.kind === 'once' && schedule.runAt ? date(schedule.runAt) : label,
    timeZone: schedule.timeZone,
  });
}

function useScheduleRunner(schedule: Schedule, activity: Activity[], onStart?: () => void) {
  const { t } = useTranslation('common');
  const dateFormat = useDateFormat();
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [runError, setRunError] = useState('');
  const [resultTurnId, setResultTurnId] = useState<string>();
  const pendingRun = useRef<{ requestId: string; expectedRevision: number } | null>(null);
  const stoppedTurnId = useRef<string | null>(null);
  const working = useRef(false);
  const change = useDirectChange(schedule.id);
  const date = (value: string) => scheduleDate(value, schedule.timeZone, dateFormat);
  const canPause =
    schedule.enabled ||
    schedule.kind !== 'once' ||
    Boolean(schedule.runAt && Date.parse(schedule.runAt) > Date.now());
  const ranOnce =
    schedule.kind === 'once' &&
    !schedule.enabled &&
    schedule.lastRun &&
    Boolean(schedule.runAt && Date.parse(schedule.runAt) <= Date.now());
  const { activeRun, lastRun } = schedule;
  const live = activity.find(
    (item) =>
      item.scheduleId === schedule.id &&
      item.doing !== 'queued' &&
      item.turnId !== stoppedTurnId.current &&
      (activeRun
        ? activeRun.status !== 'waiting' && activeRun.turnId === item.turnId
        : !lastRun || (item.runId !== lastRun.id && item.since > lastRun.createdAt)),
  );
  const activeStatus = live ? 'running' : activeRun?.status;
  const questionMessageId =
    activeStatus === 'waiting' ? (activeRun?.questionMessageId ?? null) : null;
  const runLabel = starting
    ? t('settings:schedules.starting')
    : activeStatus
      ? statusLabel(activeStatus, t)
      : pendingRun.current
        ? i18n.t('common:tryAgain')
        : i18n.t('settings:schedules.runNow');
  async function runNow() {
    if (working.current || activeStatus) return;
    working.current = true;
    setStarting(true);
    setRunError('');
    onStart?.();
    const accountVersion = requestAccountVersion();
    const input = pendingRun.current ?? {
      requestId: crypto.randomUUID(),
      expectedRevision: schedule.revision,
    };
    pendingRun.current = input;
    try {
      const run = await api<{ turnId: string; activeRun: Schedule['activeRun'] }>(
        `${schedulesPath}/${encodeURIComponent(schedule.id)}/run`,
        { method: 'POST', body: JSON.stringify(input), signal: AbortSignal.timeout(45_000) },
      );
      if (accountVersion !== requestAccountVersion()) return;
      pendingRun.current = null;
      setResultTurnId(run.turnId);
      pageDataCache.update<Schedule[]>(
        schedulesPath,
        (items) =>
          items?.map((item) =>
            item.id === schedule.id ? { ...item, activeRun: run.activeRun } : item,
          ) ?? null,
      );
    } catch (cause) {
      if (accountVersion !== requestAccountVersion()) return;
      const uncertain = uncertainScheduleMutation(cause);
      if (!uncertain) pendingRun.current = null;
      setRunError(
        uncertain
          ? t('settings:schedules.runUnconfirmed', { error: errorMessage(cause) })
          : errorMessage(cause),
      );
    } finally {
      working.current = false;
      setStarting(false);
      if (accountVersion === requestAccountVersion()) {
        pageDataCache.revalidateActive('/api/schedule-runs');
        void pageDataCache.refresh(schedulesPath, true);
      }
    }
  }
  async function stopRun() {
    const turnId = activeRun?.turnId;
    if (working.current || !turnId) return;
    working.current = true;
    setStopping(true);
    setRunError('');
    const accountVersion = requestAccountVersion();
    try {
      await api(
        `${schedulesPath}/${encodeURIComponent(schedule.id)}/runs/${encodeURIComponent(turnId)}/stop`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(45_000),
        },
      );
      if (accountVersion !== requestAccountVersion()) return;
      stoppedTurnId.current = turnId;
      pageDataCache.update<Schedule[]>(
        schedulesPath,
        (items) =>
          items?.map((item) =>
            item.id === schedule.id && item.activeRun?.turnId === turnId
              ? { ...item, activeRun: null }
              : item,
          ) ?? null,
      );
    } catch (cause) {
      if (accountVersion === requestAccountVersion())
        setRunError(
          uncertainScheduleMutation(cause)
            ? t('settings:schedules.stopUnconfirmed', { error: errorMessage(cause) })
            : errorMessage(cause),
        );
    } finally {
      working.current = false;
      setStopping(false);
      if (accountVersion === requestAccountVersion()) {
        pageDataCache.revalidateActive('/api/schedule-runs');
        void pageDataCache.refresh(schedulesPath, true);
      }
    }
  }
  const timing = [
    ranOnce
      ? runState(schedule.lastRun!, t).label
      : !schedule.enabled
        ? t('settings:schedules.paused')
        : schedule.kind === 'once'
          ? t('settings:schedules.oneTime')
          : null,
    schedule.needsInstruction ? i18n.t('settings:schedules.reviewInstruction') : null,
    schedule.kind === 'once'
      ? schedule.runAt
        ? date(schedule.runAt)
        : i18n.t('settings:schedules.timeUnavailable')
      : scheduleLabel(schedule.cron ?? '', dateFormat),
    schedule.kind === 'recurring' && schedule.enabled && schedule.nextRun
      ? t('settings:schedules.nextRun', { when: date(schedule.nextRun) })
      : null,
    schedule.timeZone !== dateFormat.timeZone ? schedule.timeZone : null,
  ].filter(Boolean);
  return {
    date,
    canPause,
    activeRun,
    activeStatus,
    questionMessageId,
    live,
    runLabel,
    starting,
    stopping,
    runError,
    resultTurnId,
    change,
    timing,
    runNow,
    stopRun,
  };
}

export function ScheduleRow({
  schedule,
  activity,
  onAsk,
  onOpen,
}: {
  schedule: Schedule;
  activity: Activity[];
  onAsk(text: string): void;
  onOpen?(): void;
}) {
  const { t } = useTranslation('common');

  const dateFormat = useDateFormat();
  const [showRuns, setShowRuns] = useState(false);
  const [toggled, setOpen] = useState(false);
  const open = !onOpen && toggled;
  const detailsId = useId();
  const {
    date,
    canPause,
    activeRun,
    activeStatus,
    questionMessageId,
    live,
    runLabel,
    starting,
    stopping,
    runError,
    resultTurnId,
    change,
    timing,
    runNow,
    stopRun,
  } = useScheduleRunner(schedule, activity, () => {
    setShowRuns(true);
    if (!onOpen) setOpen(true);
  });
  function toggle() {
    if (onOpen) return onOpen();
    setOpen(!open);
    setShowRuns(true);
  }
  function toggleFromRow(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target) || target.closest('button, a, input, label')) return;
    toggle();
  }
  return (
    <article
      className="schedule-row"
      data-open={open || undefined}
      data-paused={!schedule.enabled || undefined}
    >
      <div className="schedule-row-main" onClick={toggleFromRow}>
        <div className="schedule-row-switch">
          {canPause && <PauseSwitch schedule={schedule} change={change} />}
        </div>
        <div className="schedule-row-name">
          <h2>
            <button
              type="button"
              className="schedule-row-title"
              aria-expanded={onOpen ? undefined : open}
              aria-controls={onOpen ? undefined : detailsId}
              onClick={toggle}
            >
              {schedule.title}
            </button>
          </h2>
          <p className="schedule-row-when">
            <span>
              {timing.map((part, index) => (
                <Fragment key={index}>
                  {index > 0 && '\u00a0· '}
                  <span className="schedule-row-part">{part}</span>
                </Fragment>
              ))}
            </span>
            {questionMessageId ? (
              <button
                type="button"
                className="task-status"
                data-status="needs_you"
                aria-label={t('settings:schedules.openQuestion', { title: schedule.title })}
                onClick={() => focusMessage(questionMessageId)}
              >
                <ChatCircleIcon size="xs" aria-hidden="true" />
                {t('common:turnStatus.waiting')}
              </button>
            ) : (
              activeStatus && (
                <span className="task-status" data-status={activeStatus}>
                  <StatusIcon status={activeStatus} />
                  {statusLabel(activeStatus, t)}
                </span>
              )
            )}
          </p>
        </div>
        <div className="schedule-row-model">
          <ScheduleModel schedule={schedule} />
        </div>
        <Button
          variant="ghost"
          square
          className="schedule-row-run"
          disabled={
            starting ||
            Boolean(activeStatus && !questionMessageId) ||
            change.busy ||
            change.uncertain
          }
          aria-label={t('settings:schedules.runAria', { label: runLabel, title: schedule.title })}
          title={runLabel}
          aria-busy={starting}
          aria-live="polite"
          onClick={() => {
            if (questionMessageId) focusMessage(questionMessageId);
            else void runNow();
          }}
        >
          {starting || (activeStatus && activeStatus !== 'waiting') ? (
            <CircleNotchIcon className="spin" aria-hidden="true" />
          ) : activeStatus ? (
            <StatusIcon status={activeStatus} />
          ) : (
            <PlayIcon aria-hidden="true" />
          )}
        </Button>
        {onOpen ? (
          <CaretRightIcon className="schedule-row-chevron" aria-hidden="true" />
        ) : (
          <CaretDownIcon className="schedule-row-chevron" aria-hidden="true" />
        )}
      </div>
      {live && (
        <div className="schedule-live-line">
          <LiveLine item={live} quiet={false} />
        </div>
      )}
      {schedule.needsInstruction && <Notice>{t('settings:schedules.instructionNotice')}</Notice>}
      {runError && <Notice>{runError}</Notice>}
      {!onOpen && (
        <div
          className="saved-plan-details schedule-row-details"
          id={detailsId}
          data-open={open}
          aria-hidden={!open}
          inert={!open}
        >
          <div className="saved-plan-details-content">
            <div className="schedule-row-more">
              <p className="saved-plan-description">{schedule.prompt}</p>
              <ScheduleCost schedule={schedule} />
              {schedule.baselineObservation?.status === 'verified' && (
                <p className="saved-plan-note">
                  {t('settings:schedules.baseline', {
                    value: schedule.baselineObservation.value,
                    when: date(schedule.baselineObservation.checkedAt),
                  })}
                </p>
              )}
              <div className="schedule-row-actions">
                {activeRun && (
                  <Button
                    variant="secondary"
                    disabled={stopping || starting}
                    aria-label={t('settings:schedules.stopRunAria', { title: schedule.title })}
                    aria-busy={stopping}
                    onClick={() => void stopRun()}
                  >
                    {stopping ? t('settings:schedules.stopping') : t('settings:schedules.stopRun')}
                  </Button>
                )}
                <ScheduleEditor schedule={schedule} change={change} />
                <Button
                  variant="ghost"
                  aria-label={t('settings:schedules.askNodAria', { title: schedule.title })}
                  onClick={() =>
                    onAsk(
                      scheduleAskText(
                        schedule,
                        date,
                        scheduleLabel(schedule.cron ?? '', dateFormat),
                      ),
                    )
                  }
                >
                  {t('settings:schedules.askNod')}
                </Button>
                <DeletePlan id={schedule.id} title={schedule.title} />
              </div>
              {showRuns && (
                <ScheduleRuns
                  schedule={schedule}
                  resultTurnId={resultTurnId}
                  questionMessageId={questionMessageId}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export function ScheduleDetail({
  schedule,
  activity,
  onAsk,
  askLabel,
}: {
  schedule: Schedule;
  activity: Activity[];
  onAsk(text: string): void;
  askLabel: string;
}) {
  const { t } = useTranslation('common');

  const dateFormat = useDateFormat();
  const [more, setMore] = useState(false);
  const {
    date,
    canPause,
    activeRun,
    activeStatus,
    questionMessageId,
    live,
    runLabel,
    starting,
    stopping,
    runError,
    resultTurnId,
    change,
    runNow,
    stopRun,
  } = useScheduleRunner(schedule, activity);
  const long = schedule.prompt.length > 220 || schedule.prompt.split('\n').length > 3;
  return (
    <div className="schedule-detail" data-paused={!schedule.enabled || undefined}>
      <div className="schedule-detail-actions">
        {activeRun ? (
          <Button
            variant="secondary"
            disabled={stopping || starting}
            aria-busy={stopping}
            onClick={() => void stopRun()}
          >
            {stopping ? t('settings:schedules.stopping') : t('settings:schedules.stopRun')}
          </Button>
        ) : (
          <Button
            disabled={
              starting ||
              Boolean(activeStatus && !questionMessageId) ||
              change.busy ||
              change.uncertain
            }
            aria-busy={starting}
            onClick={() => {
              if (questionMessageId) focusMessage(questionMessageId);
              else void runNow();
            }}
          >
            {questionMessageId ? t('settings:schedules.answerQuestion') : runLabel}
          </Button>
        )}
        <ScheduleEditor schedule={schedule} change={change} />
        <Button
          variant="ghost"
          onClick={() =>
            onAsk(scheduleAskText(schedule, date, scheduleLabel(schedule.cron ?? '', dateFormat)))
          }
        >
          {askLabel}
        </Button>
        <span className="schedule-detail-gap" />
        {canPause && <PauseSwitch schedule={schedule} change={change} />}
        <DeletePlan id={schedule.id} title={schedule.title} />
      </div>
      {live && (
        <div className="schedule-live-line">
          <LiveLine item={live} quiet={false} />
        </div>
      )}
      {schedule.needsInstruction && <Notice>{t('settings:schedules.instructionNotice')}</Notice>}
      {runError && <Notice>{runError}</Notice>}
      <div className="schedule-detail-card">
        <div className="schedule-detail-row">
          <span>{t('settings:schedules.model')}</span>
          <ScheduleModel schedule={schedule} />
        </div>
        <div className="schedule-detail-what">
          <span>{t('settings:schedules.whatItDoes')}</span>
          <p data-clamped={long && !more ? true : undefined}>{schedule.prompt}</p>
          {long && (
            <button type="button" className="schedule-detail-more" onClick={() => setMore(!more)}>
              {more ? t('settings:schedules.showLess') : t('settings:schedules.showMore')}
            </button>
          )}
        </div>
        {schedule.baselineObservation?.status === 'verified' && (
          <p className="saved-plan-note">
            {t('settings:schedules.baseline', {
              value: schedule.baselineObservation.value,
              when: date(schedule.baselineObservation.checkedAt),
            })}
          </p>
        )}
      </div>
      <div className="schedule-detail-cost">
        <ScheduleCost schedule={schedule} />
      </div>
      <ScheduleRuns
        schedule={schedule}
        resultTurnId={resultTurnId}
        questionMessageId={questionMessageId}
      />
    </div>
  );
}

function quietScheduleRun(run: ScheduleRun) {
  return (
    run.status === 'succeeded' &&
    !run.error &&
    !run.messageId &&
    !run.observation &&
    !run.attachmentMessageId &&
    (run.quiet ?? true)
  );
}

const channelNames = { telegram: 'Telegram', whatsapp: 'WhatsApp' } as const;

const blockReasonKeys: Record<ChannelBlockReason, string> = {
  message_owner_changed: 'settings:schedules.block.message_owner_changed',
  question_closed: 'settings:schedules.block.question_closed',
  channel_access_changed: 'settings:schedules.block.channel_access_changed',
  reply_window_closed: 'settings:schedules.block.reply_window_closed',
  message_changed: 'settings:schedules.block.message_changed',
  presentation_unavailable: 'settings:schedules.block.presentation_unavailable',
  thread_changed: 'settings:schedules.block.thread_changed',
  service_refused: 'settings:schedules.block.service_refused',
};

function runState(run: ScheduleRun, t: TFunction<'common'>) {
  const result = run.status === 'succeeded' ? run.delivery?.result : undefined;
  if (result === 'blocked')
    return { status: 'failed', label: t('settings:schedules.deliveryNotDelivered') } as const;
  if (result === 'not_confirmed')
    return { status: 'failed', label: t('settings:schedules.deliveryNotConfirmed') } as const;
  if (run.status === 'succeeded' && run.error)
    return { status: 'check', label: 'Check result' } as const;
  return { status: run.status, label: statusLabel(run.status, t) };
}

function deliveryText(delivery: ScheduleRun['delivery'], t: TFunction<'common'>) {
  if (!delivery || delivery.result === 'nothing_sent') return null;
  const channel =
    delivery.target === 'web' ? t('settings:schedules.chatApp') : channelNames[delivery.target];
  if (delivery.result === 'sent') return t('settings:schedules.deliverySent', { channel });
  if (delivery.result === 'waiting') return t('settings:schedules.deliveryWaiting', { channel });
  if (delivery.result === 'not_confirmed')
    return t('settings:schedules.deliveryUnconfirmed', { channel });
  if (delivery.result === 'blocked')
    return delivery.reason
      ? t('settings:schedules.deliveryBlocked', {
          channel,
          reason: t(blockReasonKeys[delivery.reason]),
        })
      : t('settings:schedules.deliveryBlockedNoReason', { channel });
  return delivery.target === 'web'
    ? t('settings:schedules.deliveryWeb')
    : t('settings:schedules.deliveryNotSent', { channel });
}

function ScheduleRunLine({
  run,
  selected,
  detailId,
  onSelect,
}: {
  run: ScheduleRun;
  selected: boolean;
  detailId: string;
  onSelect(): void;
}) {
  const { t } = useTranslation('common');
  const dateFormat = useDateFormat();
  const state = runState(run, t);
  return (
    <li>
      <button
        type="button"
        className="schedule-run-line"
        aria-current={selected || undefined}
        aria-controls={detailId}
        onClick={onSelect}
      >
        <time dateTime={run.scheduledFor}>
          {scheduleDate(run.scheduledFor, run.timeZone, dateFormat)}
        </time>
        <span className="task-status" data-status={state.status}>
          <StatusIcon status={state.status} />
          {state.label}
        </span>
        <span className="schedule-run-preview">
          {(() => {
            const failure =
              run.modelFailed && run.error
                ? describeModelFailure(run.error, (key, params) => t(key, params ?? {}))
                : undefined;
            return failure
              ? `${failure.title} — ${failure.guidance}`
              : run.error ||
                  run.messagePreview ||
                  run.observation?.summary ||
                  (quietScheduleRun(run) ? i18n.t('settings:schedules.checkedNothing') : '');
          })()}
        </span>
        <span className="schedule-run-cost">
          {typeof run.costUsd === 'number' ? money(run.costUsd) : ''}
        </span>
      </button>
    </li>
  );
}

function ScheduleRunDetail({
  run,
  id,
  questionMessageId,
}: {
  run: ScheduleRun;
  id: string;
  questionMessageId: string | null;
}) {
  const { t } = useTranslation('common');

  const dateFormat = useDateFormat();
  const date = (value: string) => scheduleDate(value, run.timeZone, dateFormat);
  const text = run.messageText || run.messagePreview || '';
  const state = runState(run, t);
  const facts = [
    typeof run.costUsd === 'number'
      ? t(
          ['queued', 'running', 'waiting'].includes(run.status)
            ? 'settings:schedules.costSoFar'
            : 'settings:schedules.costRecorded',
          { cost: money(run.costUsd) },
        )
      : null,
    run.timeZone !== dateFormat.timeZone ? run.timeZone : null,
    deliveryText(run.delivery, t),
  ].filter(Boolean);
  return (
    <section
      className="schedule-run-detail"
      id={id}
      aria-label={t('settings:schedules.runDetailAria', {
        title: run.title,
        when: date(run.scheduledFor),
      })}
    >
      <div className="schedule-run-detail-heading">
        <time dateTime={run.scheduledFor}>{date(run.scheduledFor)}</time>
        {questionMessageId ? (
          <button
            type="button"
            className="task-status"
            data-status={run.status}
            aria-label={t('settings:schedules.openQuestion', { title: run.title })}
            onClick={() => focusMessage(questionMessageId)}
          >
            <StatusIcon status={run.status} />
            {statusLabel(run.status, t)}
          </button>
        ) : (
          <span className="task-status" data-status={state.status}>
            <StatusIcon status={state.status} />
            {state.label}
          </span>
        )}
      </div>
      {facts.length > 0 && <p className="saved-plan-note">{facts.join(' · ')}</p>}
      {run.error &&
        (() => {
          const failure = run.modelFailed
            ? describeModelFailure(run.error, (key, params) => t(key, params ?? {}))
            : undefined;
          return failure ? (
            <div className="schedule-run-error">
              <ModelFailureInline failure={failure} />
            </div>
          ) : (
            <p className={run.status === 'succeeded' ? 'saved-plan-note' : 'schedule-run-error'}>
              {run.error}
            </p>
          );
        })()}
      {run.observation && (
        <p className="saved-plan-note">
          {run.observation.status === 'verified'
            ? run.observation.value
            : t('settings:schedules.sourceUnavailable')}{' '}
          · {t('settings:schedules.checked')}{' '}
          <time dateTime={run.observation.checkedAt}>{date(run.observation.checkedAt)}</time> ·{' '}
          {run.observation.summary}{' '}
          <a href={run.observation.sourceUrl} target="_blank" rel="noopener noreferrer">
            {t('settings:schedules.source')}
          </a>
        </p>
      )}
      {text.trim() ? (
        <div className="schedule-run-text">
          <MessageText text={text} />
        </div>
      ) : (
        quietScheduleRun(run) && (
          <p className="saved-plan-note">{t('settings:schedules.checkedNothingNote')}</p>
        )
      )}
      {run.attachmentMessageId && (
        <Button
          variant="ghost"
          className="schedule-run-files"
          onClick={() => focusMessage(run.attachmentMessageId!)}
        >
          {t('settings:schedules.showFiles')}
        </Button>
      )}
    </section>
  );
}

function ScheduleRuns({
  schedule,
  resultTurnId,
  questionMessageId,
}: {
  schedule: Schedule;
  resultTurnId?: string;
  questionMessageId: string | null;
}) {
  const { t } = useTranslation('common');

  const history = useScheduleHistory(schedule.id);
  const [selectedId, setSelectedId] = useState<string>();
  const detailId = useId();
  useEffect(() => {
    if (resultTurnId) setSelectedId(undefined);
  }, [resultTurnId]);
  const selected =
    history.runs.find((run) => run.id === selectedId) ??
    history.runs.find((run) => run.turnId === resultTurnId) ??
    history.runs[0];
  return (
    <section
      className="schedule-runs"
      aria-label={t('settings:schedules.runsAria', { title: schedule.title })}
    >
      <h3>{t('settings:schedules.runs')}</h3>
      {history.error && (
        <Notice>
          {t('settings:schedules.loadRunsFailed')} {history.error}{' '}
          <Button
            variant="ghost"
            disabled={history.refreshing}
            onClick={() => void history.refresh()}
          >
            {history.refreshing ? t('common:retrying') : t('common:tryAgain')}
          </Button>
        </Notice>
      )}
      {!history.data && history.loading && <Loading label={t('settings:schedules.runsLoading')} />}
      {history.data && !history.runs.length && (
        <p className="saved-plan-note">{t('settings:schedules.noRuns')}</p>
      )}
      {selected && (
        <div className="schedule-runs-body">
          <div className="schedule-runs-index">
            <ol className="schedule-run-lines">
              {history.runs.map((run) => (
                <ScheduleRunLine
                  key={run.id}
                  run={run}
                  selected={run.id === selected.id}
                  detailId={detailId}
                  onSelect={() => setSelectedId(run.id)}
                />
              ))}
            </ol>
            {history.earlierError && <Notice>{history.earlierError}</Notice>}
            {history.cursor && (
              <Button
                variant="ghost"
                className="schedule-history-more"
                disabled={history.loadingEarlier}
                onClick={() => void history.loadEarlier()}
              >
                {history.loadingEarlier ? t('common:loading') : t('settings:schedules.loadEarlier')}
              </Button>
            )}
          </div>
          <ScheduleRunDetail
            run={selected}
            id={detailId}
            questionMessageId={selected.id === schedule.activeRun?.runId ? questionMessageId : null}
          />
        </div>
      )}
    </section>
  );
}

function useScheduleHistory(scheduleId: string) {
  const { t } = useTranslation('common');
  const historyPath = `/api/schedule-runs?scheduleId=${encodeURIComponent(scheduleId)}&limit=10`;
  const recent = usePageData<ScheduleHistory>(historyPath);
  const [earlier, setEarlier] = useState<ScheduleHistory | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const cursor = earlier ? earlier.nextCursor : recent.data?.nextCursor;
  const runs = [
    ...new Map(
      [...(earlier?.runs ?? []), ...(recent.data?.runs ?? [])].map((run) => [run.id, run]),
    ).values(),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  async function loadEarlier() {
    if (!cursor || loadingEarlier) return;
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setLoadingEarlier(true);
    setEarlierError('');
    try {
      const next = await api<ScheduleHistory>(
        `${historyPath}&cursor=${encodeURIComponent(cursor)}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted)
        setEarlier({ runs: [...runs, ...next.runs], nextCursor: next.nextCursor });
    } catch (cause) {
      if (!controller.signal.aborted)
        setEarlierError(t('settings:schedules.loadEarlierFailed', { error: errorMessage(cause) }));
    } finally {
      if (!controller.signal.aborted) setLoadingEarlier(false);
    }
  }
  return { ...recent, runs, cursor, loadEarlier, loadingEarlier, earlierError };
}
