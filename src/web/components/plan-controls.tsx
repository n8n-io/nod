import { useEffect, useId, useRef, useState } from 'react';
import { CircleNotchIcon, PencilSimpleIcon, PlusIcon } from '../ui/icons';
import type { PhoneOffer, Schedule } from '../../shared/contracts';
import { Switch } from '../ui/switch';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Toast, Toaster, createToaster } from '../ui/toast';
import { api, ApiError, errorMessage, requestAccountVersion } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import {
  reconcileSchedule,
  scheduleMatchesPatch,
  schedulesPath,
  uncertainScheduleMutation,
} from '../lib/schedule-reconciliation';
import { newPlanPrompt } from '../lib/schedules';
import { OnDemand } from './on-demand';
import '../pages/plan-controls.css';
import './plan-controls.css';

const loadForms = () => import('./schedule-forms');
const loadPhoneOffer = () => import('./phone-offer');

async function patchSchedule(id: string, body: Record<string, unknown>) {
  const saved = await api<Schedule>(`${schedulesPath}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  pageDataCache.update<Schedule[]>(schedulesPath, (items) =>
    items ? items.map((entry) => (entry.id === id ? { ...entry, ...saved } : entry)) : items,
  );
  void pageDataCache.refresh(schedulesPath, true);
  return saved;
}

type PlanNote = {
  text: string;
  kind?: 'info' | 'error';
  undo?(): void;
  phoneOffer?: PhoneOffer;
};
const planToasts = createToaster<PlanNote>();
function showToast(value: PlanNote | null) {
  planToasts.close();
  if (value)
    planToasts.add({
      description: value.text,
      type: value.kind ?? 'success',
      priority: value.kind === 'error' ? 'high' : 'low',
      timeout: value.phoneOffer ? 0 : 6000,
      data: value,
    });
}

export function PlanToast() {
  useEffect(() => () => showToast(null), []);
  return (
    <Toaster toaster={planToasts} className="plan-toast">
      {(toast) => (
        <Toast.Root key={toast.id} toast={toast}>
          <div className={`notice notice-${toast.type}`}>
            <Toast.Description render={<span />} />
            {toast.data?.undo && (
              <Button
                variant="ghost"
                onClick={() => {
                  showToast(null);
                  toast.data?.undo?.();
                }}
              >
                Undo
              </Button>
            )}
          </div>
          {toast.data?.phoneOffer && (
            <OnDemand load={loadPhoneOffer}>
              {({ PhoneOfferCard }) => (
                <PhoneOfferCard
                  offer={toast.data!.phoneOffer!}
                  path="form"
                  viewKey={toast.id}
                  onAnswered={() => showToast(null)}
                />
              )}
            </OnDemand>
          )}
        </Toast.Root>
      )}
    </Toaster>
  );
}

export function useDirectChange(id: string) {
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const working = useRef(false);
  const pending = useRef<{
    body: Record<string, unknown>;
    note: string;
    undo?: Record<string, unknown>;
    accountVersion: number;
  } | null>(null);
  const unknownText =
    'The change may still finish. Check schedule status before changing it again.';
  const retryText =
    'The change may still finish. The schedule is unchanged. Check again or try again.';
  function complete(saved: Schedule, note: string, undo?: Record<string, unknown>) {
    pending.current = null;
    setUncertain(false);
    setRetryable(false);
    showToast({
      text: note,
      ...(undo
        ? {
            undo: () =>
              void apply(
                { ...undo, expectedRevision: saved.revision },
                `Undid the change to ${saved.title}.`,
              ),
          }
        : {}),
    });
  }
  async function settle(change: NonNullable<typeof pending.current>, checked = false) {
    const result = await reconcileSchedule(
      id,
      (schedule) => scheduleMatchesPatch(schedule, change.body),
      change.accountVersion,
    );
    if (result.status === 'aborted') return 'The schedule status could not be checked.';
    if (result.schedules) pageDataCache.update<Schedule[]>(schedulesPath, () => result.schedules!);
    if (result.status === 'confirmed') {
      const saved = result.schedules.find((schedule) => schedule.id === id)!;
      complete(saved, change.note, change.undo);
      void pageDataCache.refresh(schedulesPath, true);
      return;
    }
    const current = result.schedules?.find((schedule) => schedule.id === id);
    const expectedRevision = change.body.expectedRevision;
    if (current && typeof expectedRevision === 'number' && current.revision > expectedRevision) {
      const conflict = 'The schedule changed. Review its current settings before trying again.';
      pending.current = null;
      setUncertain(false);
      setRetryable(false);
      showToast({ text: conflict, kind: 'info' });
      return conflict;
    }
    const canRetry = checked && current?.revision === expectedRevision;
    pending.current = change;
    setUncertain(true);
    setRetryable(canRetry);
    showToast({ text: canRetry ? retryText : unknownText, kind: 'info' });
    return canRetry ? retryText : unknownText;
  }
  async function apply(
    body: Record<string, unknown>,
    note: string,
    undo?: Record<string, unknown>,
    reconcileConflict = false,
  ) {
    if (working.current || pending.current) return unknownText;
    working.current = true;
    setBusy(true);
    const change = { body, note, undo, accountVersion: requestAccountVersion() };
    try {
      const saved = await patchSchedule(id, body);
      complete(saved, note, undo);
    } catch (cause) {
      if (uncertainScheduleMutation(cause)) return await settle(change);
      if (cause instanceof ApiError && cause.status === 409 && reconcileConflict)
        return await settle(change);
      if (cause instanceof ApiError && cause.status === 409)
        void pageDataCache.refresh(schedulesPath, true);
      const error = errorMessage(cause);
      showToast({ text: error, kind: 'error' });
      return error;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function check() {
    const change = pending.current;
    if (!change || working.current) return;
    working.current = true;
    setBusy(true);
    try {
      return await settle(change, true);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function retry() {
    const change = pending.current;
    if (!change || !retryable || working.current) return unknownText;
    pending.current = null;
    setUncertain(false);
    setRetryable(false);
    return apply(change.body, change.note, change.undo, true);
  }
  return { busy, uncertain, retryable, apply, check, retry };
}

export type ScheduleChange = ReturnType<typeof useDirectChange>;

function pauseNote(pausing: boolean, title: string) {
  return pausing
    ? `Paused ${title}. Nod will not run it until you resume it.`
    : `Resumed ${title}.`;
}

export function PauseSwitch({ schedule, change }: { schedule: Schedule; change: ScheduleChange }) {
  return (
    <>
      {change.busy && <CircleNotchIcon className="spin" aria-label="Saving" />}
      {change.uncertain && (
        <>
          <Button variant="ghost" disabled={change.busy} onClick={() => void change.check()}>
            Check status
          </Button>
          {change.retryable && (
            <Button variant="secondary" disabled={change.busy} onClick={() => void change.retry()}>
              Try again
            </Button>
          )}
        </>
      )}
      <Switch
        checked={schedule.enabled}
        aria-label={`${schedule.title} active`}
        disabled={change.uncertain || (!schedule.enabled && schedule.needsInstruction)}
        readOnly={change.busy}
        onCheckedChange={() =>
          void change.apply(
            { enabled: !schedule.enabled, expectedRevision: schedule.revision },
            pauseNote(schedule.enabled, schedule.title),
            schedule.needsInstruction ? undefined : { enabled: schedule.enabled },
          )
        }
      />
    </>
  );
}

export function ScheduleEditor({
  schedule,
  change,
}: {
  schedule: Schedule;
  change: ScheduleChange;
}) {
  const [editing, setEditing] = useState<Schedule | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="secondary"
        disabled={change.busy}
        aria-haspopup="dialog"
        aria-expanded={Boolean(editing)}
        aria-controls={editing ? id : undefined}
        aria-label={`Edit schedule ${schedule.title}`}
        onClick={() => setEditing({ ...schedule })}
      >
        <PencilSimpleIcon size="nav" aria-hidden="true" />
        Edit schedule
      </Button>
      {editing && (
        <OnDemand load={loadForms} onDismiss={() => setEditing(null)}>
          {({ ScheduleEditorForm }) => (
            <Dialog
              open
              onOpenChange={(open) => {
                if (!open && !change.busy) setEditing(null);
              }}
            >
              <DialogContent
                id={id}
                bare
                className="schedule-editor-dialog"
                aria-busy={change.busy}
                finalFocus={trigger}
              >
                <DialogTitle>Edit schedule</DialogTitle>
                <ScheduleEditorForm
                  schedule={editing}
                  change={change}
                  onClose={() => setEditing(null)}
                />
              </DialogContent>
            </Dialog>
          )}
        </OnDemand>
      )}
    </>
  );
}

export function ScheduleTask({ taskId, onCreated }: { taskId: string; onCreated?(): void }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <OnDemand load={loadForms}>
      {({ TaskScheduleForm }) => (
        <TaskScheduleForm
          key={taskId}
          taskId={taskId}
          onClose={() => setOpen(false)}
          onCreated={(note) => {
            showToast(note);
            setOpen(false);
            onCreated?.();
          }}
        />
      )}
    </OnDemand>
  ) : (
    <div className="saved-plan-footer">
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        Schedule task
      </Button>
    </div>
  );
}

export function NewPlan({ onAsk }: { onAsk(text: string): void }) {
  return (
    <Button onClick={() => onAsk(newPlanPrompt)}>
      <PlusIcon aria-hidden="true" />
      New schedule
    </Button>
  );
}
