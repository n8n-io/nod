import { useEffect, useId, useRef, useState } from 'react';
import { loadToasts } from '../ui/toast';
import type { PhoneOffer, Schedule } from '../../shared/contracts';
import { Checkbox } from '../ui/checkbox';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input, Textarea } from '../ui/input';
import { Notice } from '../ui/notice';
import Select from '../ui/select';
import { TimeZonePicker } from '../ui/time-zone-picker';
import { api, ApiError, errorMessage } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { navigate } from '../lib/navigation';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import {
  readSchedule,
  scheduleExpression,
  scheduleLocalTime,
  scheduleRunAt,
  scheduleWeekDays,
  type ScheduleFrequency,
} from '../lib/schedules';
import type { ScheduleChange } from './plan-controls';

const frequencies = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
];

const weekDays = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
  value: String(day),
  label: scheduleWeekDays[day],
}));

const monthDays = Array.from({ length: 31 }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
}));

function DaySelect({
  frequency,
  ...props
}: {
  frequency: 'weekly' | 'monthly';
  value: string;
  disabled: boolean;
  onValueChange(value: string): void;
}) {
  return frequency === 'weekly' ? (
    <Field label="Day">
      <Select {...props} options={weekDays} />
    </Field>
  ) : (
    <Field label="Day of month">
      <Select {...props} options={monthDays} filter="days" />
    </Field>
  );
}

export function ScheduleEditorForm({
  schedule,
  change,
  onClose,
}: {
  schedule: Schedule;
  change: ScheduleChange;
  onClose(): void;
}) {
  const initial = {
    title: schedule.title,
    prompt: schedule.prompt,
    ...readSchedule(schedule.cron ?? ''),
    ...(schedule.kind === 'once' && schedule.runAt
      ? scheduleLocalTime(schedule.runAt, schedule.timeZone)
      : { date: '' }),
    timeZone: schedule.timeZone,
  };
  const dateFormat = useDateFormat();
  const [draft, setDraft] = useState(initial);
  useEffect(loadToasts, []);
  const [error, setError] = useState('');
  const timeZoneLabel = useId();
  const [nextRun, setNextRun] = useState<string | null>(schedule.nextRun);
  const [previewError, setPreviewError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const timingDirty =
    draft.frequency !== initial.frequency ||
    draft.time !== initial.time ||
    draft.day !== initial.day ||
    draft.date !== initial.date ||
    draft.timeZone !== initial.timeZone;
  const [confirmed, setConfirmed] = useState(false);
  const repeatPrompt = schedule.needsInstruction && draft.prompt.trim() === schedule.prompt;
  const savePrompt = repeatPrompt && confirmed;
  const dirty =
    savePrompt ||
    timingDirty ||
    draft.title.trim() !== schedule.title ||
    draft.prompt.trim() !== schedule.prompt;
  const locked = change.busy || change.uncertain;
  const timing = () => ({
    timeZone: draft.timeZone,
    ...(schedule.kind === 'once'
      ? { runAt: scheduleRunAt(draft.date, draft.time, draft.timeZone) }
      : {
          cron: scheduleExpression(
            draft.frequency,
            draft.time,
            draft.day,
            schedule.cron ?? undefined,
          ),
        }),
  });
  useEffect(() => {
    setPreviewError('');
    if (!timingDirty) {
      setNextRun(schedule.nextRun);
      setPreviewing(false);
      return;
    }
    const controller = new AbortController();
    setNextRun(null);
    setPreviewing(true);
    const timer = setTimeout(() => {
      try {
        void api<{ nextRun: string | null }>(`/api/schedules/${schedule.id}/preview`, {
          method: 'POST',
          body: JSON.stringify(timing()),
          signal: controller.signal,
        })
          .then((result) => {
            if (!controller.signal.aborted) {
              setNextRun(result.nextRun);
              setPreviewing(false);
            }
          })
          .catch((cause) => {
            if (!controller.signal.aborted) {
              setPreviewError(errorMessage(cause));
              setPreviewing(false);
            }
          });
      } catch (cause) {
        setPreviewError(errorMessage(cause));
        setPreviewing(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft.frequency, draft.time, draft.day, draft.date, draft.timeZone, timingDirty, schedule]);
  const update = (value: Partial<typeof draft>) => {
    setDraft((previous) => ({ ...previous, ...value }));
    setError('');
  };
  return (
    <form
      className="schedule-editor-form"
      aria-label={`Edit ${schedule.title}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!dirty || locked || !draft.title.trim() || !draft.prompt.trim()) return;
        try {
          const values = {
            title: draft.title.trim(),
            prompt: draft.prompt.trim(),
            ...(timingDirty ? timing() : {}),
          };
          const body = Object.fromEntries(
            Object.entries(values).filter(
              ([key, value]) =>
                (key === 'prompt' && savePrompt) || value !== schedule[key as keyof Schedule],
            ),
          );
          const undo = Object.fromEntries(
            Object.keys(body).map((key) => [key, schedule[key as keyof Schedule]]),
          );
          setError('');
          void change
            .apply(
              { ...body, expectedRevision: schedule.revision },
              `Updated ${draft.title.trim()}.`,
              schedule.needsInstruction && 'prompt' in body ? undefined : undo,
            )
            .then((error) => {
              if (error) setError(error);
              else onClose();
            });
        } catch (cause) {
          setError(errorMessage(cause));
        }
      }}
    >
      <div className="schedule-editor-fields">
        <Field label="Name">
          <Input
            value={draft.title}
            maxLength={160}
            required
            disabled={locked}
            onChange={(event) => update({ title: event.target.value })}
          />
        </Field>
        <Field label="What Nod should do">
          <Textarea
            rows={4}
            value={draft.prompt}
            required
            disabled={locked}
            onChange={(event) => update({ prompt: event.target.value })}
          />
        </Field>
        {repeatPrompt && (
          <label className="field-hint">
            <Checkbox checked={confirmed} disabled={locked} onCheckedChange={setConfirmed} /> Use
            this text as my complete instruction for future runs.
          </label>
        )}
        <div className="schedule-editor-timing" role="group" aria-label="Timing">
          <div
            className="schedule-timing-fields"
            data-columns={
              schedule.kind === 'recurring' && ['weekly', 'monthly'].includes(draft.frequency)
                ? 3
                : 2
            }
            data-custom={
              (schedule.kind === 'recurring' && draft.frequency === 'custom') || undefined
            }
          >
            {schedule.kind === 'once' ? (
              <Field label="Date">
                <Input
                  type="date"
                  value={draft.date}
                  required
                  disabled={locked}
                  onChange={(event) => update({ date: event.target.value })}
                />
              </Field>
            ) : (
              <Field label="Repeat">
                <Select
                  value={draft.frequency}
                  options={
                    initial.frequency === 'custom'
                      ? [...frequencies, { value: 'custom', label: 'Custom schedule' }]
                      : frequencies
                  }
                  disabled={locked}
                  onValueChange={(frequency) =>
                    update({
                      frequency: frequency as ScheduleFrequency,
                      day: initial.frequency === frequency ? initial.day : '1',
                    })
                  }
                />
              </Field>
            )}
            {schedule.kind === 'recurring' &&
              (draft.frequency === 'weekly' || draft.frequency === 'monthly') && (
                <DaySelect
                  frequency={draft.frequency}
                  value={draft.day}
                  disabled={locked}
                  onValueChange={(day) => update({ day })}
                />
              )}
            {(schedule.kind === 'once' || draft.frequency !== 'custom') && (
              <Field label="Time">
                <Input
                  type="time"
                  value={draft.time}
                  required
                  disabled={locked}
                  onChange={(event) => update({ time: event.target.value })}
                />
              </Field>
            )}
            <div className="schedule-timing-field schedule-time-zone">
              <span className="field-label" id={timeZoneLabel}>
                Time zone
              </span>
              <TimeZonePicker
                value={draft.timeZone}
                savedZone={schedule.timeZone}
                disabled={locked}
                aria-labelledby={timeZoneLabel}
                onValueChange={(timeZone) => update({ timeZone })}
              />
            </div>
          </div>
          {schedule.kind === 'recurring' && draft.frequency === 'custom' && (
            <p className="field-hint">
              Custom timing is kept as saved. Choose a repeat option to replace it, or ask Nod to
              adjust it.
            </p>
          )}
          {schedule.kind === 'recurring' &&
            draft.frequency === 'monthly' &&
            Number(draft.day) > 28 && (
              <p className="field-hint">Months without this day are skipped.</p>
            )}
          <div
            className="schedule-editor-status"
            role="status"
            data-error={Boolean(previewError) || undefined}
          >
            {previewError ||
              (nextRun ? (
                <>
                  {schedule.enabled ? 'Next run:' : 'Next run if enabled:'}{' '}
                  {formatDateTime(nextRun, dateFormat, { timeZone: draft.timeZone })} (
                  {draft.timeZone})
                </>
              ) : previewing ? (
                'Checking next run…'
              ) : timingDirty ? (
                'No upcoming run for this timing.'
              ) : null)}
          </div>
        </div>
        {(error || change.uncertain) && (
          <Notice>
            {error || 'The schedule status is still unconfirmed.'}
            {change.uncertain && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={change.busy}
                  onClick={() =>
                    void change.check().then((result) => {
                      if (result) setError(result);
                      else onClose();
                    })
                  }
                >
                  Check status
                </Button>
                {change.retryable && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={change.busy}
                    onClick={() =>
                      void change.retry().then((result) => {
                        if (result) setError(result);
                        else onClose();
                      })
                    }
                  >
                    Try again
                  </Button>
                )}
              </>
            )}
          </Notice>
        )}
      </div>
      <div className="schedule-timing-actions">
        <Button type="button" variant="ghost" disabled={change.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!dirty || locked || !draft.title.trim() || !draft.prompt.trim()}
        >
          {change.busy ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

export function TaskScheduleForm({
  taskId,
  onClose,
  onCreated,
}: {
  taskId: string;
  onClose(): void;
  onCreated(note: { text: string; phoneOffer?: PhoneOffer }): void;
}) {
  const format = useDateFormat();
  const [draft, setDraft] = useState<{
    title: string;
    prompt: string;
    omittedSensitive: boolean;
    hasAttachments: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [frequency, setFrequency] = useState<ScheduleFrequency | ''>('');
  const [day, setDay] = useState('1');
  const [time, setTime] = useState('09:00');
  const [timeZone, setTimeZone] = useState(format.timeZone);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const zoneLabel = useId();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setDraft(null);
    setError('');
    void api<NonNullable<typeof draft>>(`/api/tasks/${encodeURIComponent(taskId)}/schedule-draft`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
    })
      .then((value) => {
        if (!controller.signal.aborted) setDraft(value);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [taskId, attempt]);
  const valid = Boolean(
    !uncertain && draft?.title.trim() && draft.prompt.trim() && frequency && time,
  );
  async function submit() {
    if (!valid || !draft || !frequency || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    let unconfirmed = false;
    try {
      const { phoneOffer, ...saved } = await api<Schedule & { phoneOffer?: PhoneOffer }>(
        '/api/schedules',
        {
          method: 'POST',
          body: JSON.stringify({
            title: draft.title.trim(),
            prompt: draft.prompt.trim(),
            kind: 'recurring',
            cron: scheduleExpression(frequency, time, day),
            timeZone,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      pageDataCache.update<Schedule[]>('/api/schedules', (items) => [saved, ...(items ?? [])]);
      void pageDataCache.refresh('/api/schedules', true);
      if (mounted.current) {
        onCreated({ text: `Scheduled ${saved.title}.`, phoneOffer });
      }
    } catch (cause) {
      unconfirmed = !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500);
      if (mounted.current) {
        setUncertain(unconfirmed);
        setError(
          unconfirmed
            ? 'Could not confirm whether the schedule was saved. Check Scheduled before creating another schedule.'
            : errorMessage(cause),
        );
      }
    } finally {
      submitting.current = unconfirmed;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <form
      className="schedule-timing task-schedule-form"
      aria-label="Schedule completed task"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {draft ? (
        <>
          <p className="field-hint">Review the original requests and adapt them for future runs.</p>
          <Field label="Name">
            <Input
              value={draft.title}
              disabled={busy}
              required
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
          </Field>
          <Field label="Instructions for each run">
            <Textarea
              rows={5}
              value={draft.prompt}
              disabled={busy}
              required
              onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
            />
          </Field>
          {draft.omittedSensitive && (
            <Notice kind="info">
              Sign-in codes and messages containing sensitive details were left out. Review the
              remaining instructions.
            </Notice>
          )}
          {draft.hasAttachments && (
            <Notice kind="info">
              Attachments from this task are not added to the schedule. Include the details each run
              needs.
            </Notice>
          )}
          <div className="schedule-timing-fields">
            <Field label="Repeat">
              <Select
                value={frequency}
                placeholder="Choose frequency"
                options={frequencies}
                disabled={busy}
                onValueChange={(value) => {
                  setFrequency(value as ScheduleFrequency);
                  setDay('1');
                }}
              />
            </Field>
            {(frequency === 'weekly' || frequency === 'monthly') && (
              <DaySelect frequency={frequency} value={day} disabled={busy} onValueChange={setDay} />
            )}
            <Field label="Time">
              <Input
                type="time"
                value={time}
                required
                disabled={busy}
                onChange={(event) => setTime(event.target.value)}
              />
            </Field>
            <div className="schedule-timing-field schedule-time-zone">
              <span className="field-label" id={zoneLabel}>
                Time zone
              </span>
              <TimeZonePicker
                value={timeZone}
                savedZone={format.timeZone}
                disabled={busy}
                aria-labelledby={zoneLabel}
                onValueChange={setTimeZone}
              />
            </div>
          </div>
          {frequency === 'monthly' && Number(day) > 28 && (
            <p className="field-hint">Months without this day are skipped.</p>
          )}
        </>
      ) : !error ? (
        <p role="status">Loading task instructions…</p>
      ) : null}
      {error && (
        <Notice>
          {error}
          {!draft && (
            <Button type="button" variant="ghost" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          )}
        </Notice>
      )}
      <div className="schedule-timing-actions">
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {uncertain && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              void pageDataCache.refresh('/api/schedules', true);
              onClose();
              navigate('/tasks');
            }}
          >
            View schedules
          </Button>
        )}
        {draft && (
          <Button type="submit" disabled={busy || !valid}>
            {busy ? 'Creating…' : 'Create schedule'}
          </Button>
        )}
      </div>
    </form>
  );
}
