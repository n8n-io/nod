import { useEffect, useId, useRef, useState } from 'react';
import type {
  ChannelBlockReason,
  Schedule,
  ScheduleHistory,
  ScheduleRun,
} from '../../shared/contracts';
import { StatusIcon, statusLabels, runState } from '../components/turn-status';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { scheduleDate } from '../lib/schedules';
import { useDateFormat } from '../lib/date-format';
import { describeModelFailure } from '../../shared/model-quota';
import { ModelFailureInline } from '../components/model-failure';
import { MessageText } from '../components/message';
import { Button } from '../ui/button';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { money } from '../lib/money';
import { focusMessage } from '../lib/bots';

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

const blockReasons: Record<ChannelBlockReason, string> = {
  message_owner_changed: 'the message belongs to another account',
  question_closed: 'the question was already answered',
  channel_access_changed: 'channel access changed',
  reply_window_closed: "the chat app's reply window closed",
  message_changed: 'the message changed',
  presentation_unavailable: "Nod couldn't prepare the message",
  thread_changed: 'the conversation changed',
  service_refused: 'the chat app refused it',
};

function deliveryText(delivery: ScheduleRun['delivery']) {
  if (!delivery || delivery.result === 'nothing_sent') return null;
  const channel = delivery.target === 'web' ? 'your chat app' : channelNames[delivery.target];
  if (delivery.result === 'sent') return `Sent to ${channel}`;
  if (delivery.result === 'waiting') return `Waiting to send to ${channel}`;
  if (delivery.result === 'not_confirmed') return `${channel} didn't confirm delivery`;
  if (delivery.result === 'blocked')
    return `Didn't reach ${channel}${delivery.reason ? `: ${blockReasons[delivery.reason]}` : ''}`;
  return delivery.target === 'web' ? 'Shown in Nod only' : `Not sent to ${channel}`;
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
  const dateFormat = useDateFormat();
  const state = runState(run);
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
              run.modelFailed && run.error ? describeModelFailure(run.error) : undefined;
            return failure
              ? `${failure.title} — ${failure.guidance}`
              : run.error ||
                  run.messagePreview ||
                  run.observation?.summary ||
                  (quietScheduleRun(run) ? 'Checked — nothing to send' : '');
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
  const dateFormat = useDateFormat();
  const date = (value: string) => scheduleDate(value, run.timeZone, dateFormat);
  const text = run.messageText || run.messagePreview || '';
  const state = runState(run);
  const facts = [
    typeof run.costUsd === 'number'
      ? `${money(run.costUsd)}${['queued', 'running', 'waiting'].includes(run.status) ? ' so far' : ' recorded cost'}`
      : null,
    run.timeZone !== dateFormat.timeZone ? run.timeZone : null,
    deliveryText(run.delivery),
  ].filter(Boolean);
  return (
    <section
      className="schedule-run-detail"
      id={id}
      aria-label={`${run.title}, ${date(run.scheduledFor)}`}
    >
      <div className="schedule-run-detail-heading">
        <time dateTime={run.scheduledFor}>{date(run.scheduledFor)}</time>
        {questionMessageId ? (
          <button
            type="button"
            className="task-status"
            data-status={run.status}
            aria-label={`Open the question for ${run.title}`}
            onClick={() => focusMessage(questionMessageId)}
          >
            <StatusIcon status={run.status} />
            {statusLabels[run.status]}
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
          const failure = run.modelFailed ? describeModelFailure(run.error) : undefined;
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
          {run.observation.status === 'verified' ? run.observation.value : 'Source unavailable'} ·{' '}
          Checked{' '}
          <time dateTime={run.observation.checkedAt}>{date(run.observation.checkedAt)}</time> ·{' '}
          {run.observation.summary}{' '}
          <a href={run.observation.sourceUrl} target="_blank" rel="noopener noreferrer">
            Source
          </a>
        </p>
      )}
      {text.trim() ? (
        <div className="schedule-run-text">
          <MessageText text={text} />
        </div>
      ) : (
        quietScheduleRun(run) && <p className="saved-plan-note">Checked — nothing to send.</p>
      )}
      {run.attachmentMessageId && (
        <Button
          variant="ghost"
          className="schedule-run-files"
          onClick={() => focusMessage(run.attachmentMessageId!)}
        >
          Show files in chat
        </Button>
      )}
    </section>
  );
}

export function ScheduleRuns({
  schedule,
  resultTurnId,
  questionMessageId,
}: {
  schedule: Schedule;
  resultTurnId?: string;
  questionMessageId: string | null;
}) {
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
    <section className="schedule-runs" aria-label={`Runs for ${schedule.title}`}>
      <h3>Runs</h3>
      {history.error && (
        <Notice>
          Could not load runs. {history.error}{' '}
          <Button
            variant="ghost"
            disabled={history.refreshing}
            onClick={() => void history.refresh()}
          >
            {history.refreshing ? 'Retrying…' : 'Try again'}
          </Button>
        </Notice>
      )}
      {!history.data && history.loading && <Loading label="Loading runs…" />}
      {history.data && !history.runs.length && <p className="saved-plan-note">No runs yet.</p>}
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
                {history.loadingEarlier ? 'Loading…' : 'Load earlier runs'}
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
        setEarlierError(`Could not load earlier runs. ${errorMessage(cause)}`);
    } finally {
      if (!controller.signal.aborted) setLoadingEarlier(false);
    }
  }
  return { ...recent, runs, cursor, loadEarlier, loadingEarlier, earlierError };
}
