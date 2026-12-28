import { useEffect, useRef } from 'react';
import { CalendarDotsIcon, CaretDownIcon } from '../../ui/icons';
import type { Activity, Schedule, Task } from '../../../shared/contracts';
import { NewPlan, PlanToast } from '../../components/plan-controls';
import { Button } from '../../ui/button';
import { Loading } from '../../ui/loading';
import { Notice } from '../../ui/notice';
import { usePageData } from '../../hooks/use-page-data';
import { desktopRuntimeAvailable } from '../../lib/desktop';
import { ScheduleRow } from '../../components/schedule-row';
import { ScheduleIdeas } from '../../components/schedule-ideas';
import { TaskCard, closed } from '../../components/task-card';
import '../../components/tasks.css';

function LoadError({
  what,
  error,
  refreshing,
  retry,
}: {
  what: string;
  error: string;
  refreshing: boolean;
  retry(): Promise<unknown>;
}) {
  return (
    <Notice>
      Could not load {what}. {error}{' '}
      <Button variant="ghost" disabled={refreshing} onClick={() => void retry()}>
        {refreshing ? 'Retrying…' : 'Try again'}
      </Button>
    </Notice>
  );
}

function Pending({ label }: { label: string }) {
  return (
    <div role="status">
      <Loading label={label} />
    </div>
  );
}

export function Scheduled({
  onAsk,
  activity = [],
}: {
  onAsk(text: string): void;
  activity?: Activity[];
}) {
  const schedules = usePageData<Schedule[]>('/api/schedules');
  const tasks = usePageData<Task[]>('/api/tasks');
  const finished = (tasks.data ?? []).filter(closed);
  const running = new Set(activity.flatMap((item) => (item.taskId ? [item.taskId] : [])));
  const open = (tasks.data ?? []).filter(
    (task) =>
      !closed(task) &&
      !(
        task.messageId &&
        (task.status === 'queued' || task.status === 'working' || running.has(task.id))
      ),
  );
  const upcoming = (schedules.data ?? [])
    .filter((schedule) => schedule.enabled && schedule.nextRun)
    .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!) || a.id.localeCompare(b.id));
  const inactive = (schedules.data ?? []).filter((schedule) => !upcoming.includes(schedule));
  const inactiveGroup = useRef<HTMLDetailsElement>(null);
  const showInactiveByDefault = upcoming.length === 0;
  const hasActiveInactiveSchedule = inactive.some(
    (schedule) => schedule.activeRun || activity.some((item) => item.scheduleId === schedule.id),
  );
  useEffect(() => {
    if (hasActiveInactiveSchedule && inactiveGroup.current) inactiveGroup.current.open = true;
  }, [hasActiveInactiveSchedule, showInactiveByDefault]);
  const empty = Boolean(schedules.data && !schedules.data.length);
  return (
    <div className="content-page secondary-page tasks-page">
      <PlanToast />
      <header className="page-heading secondary-heading">
        <div className="secondary-heading-actions">
          <Button variant="ghost" onClick={() => onAsk('Show my rules')}>
            Rules
          </Button>
          {!empty && <NewPlan onAsk={onAsk} />}
        </div>
      </header>
      {desktopRuntimeAvailable() && (
        <p className="schedule-computer-note">
          Scheduled tasks don't run while your computer is off or asleep.
        </p>
      )}
      {schedules.error && (
        <LoadError
          what="schedules"
          error={schedules.error}
          refreshing={schedules.refreshing}
          retry={schedules.refresh}
        />
      )}
      {tasks.error && (
        <LoadError
          what="tasks"
          error={tasks.error}
          refreshing={tasks.refreshing}
          retry={tasks.refresh}
        />
      )}
      {!schedules.data ? (
        schedules.loading && <Pending label="Loading schedules…" />
      ) : (
        <>
          {upcoming.length ? (
            <div className="schedule-list">
              {upcoming.map((schedule) => (
                <ScheduleRow
                  key={schedule.id}
                  schedule={schedule}
                  activity={activity}
                  onAsk={onAsk}
                />
              ))}
            </div>
          ) : empty ? (
            <section className="schedule-empty" aria-labelledby="schedule-empty-title">
              <span className="schedule-empty-icon" aria-hidden="true">
                <CalendarDotsIcon />
              </span>
              <div className="schedule-empty-text">
                <h2 id="schedule-empty-title">Create your first schedule</h2>
                <p>
                  Set up a reminder, a regular summary or a check-in. Nod will help you work out
                  what to do and when.
                </p>
              </div>
              <NewPlan onAsk={onAsk} />
            </section>
          ) : (
            <p className="muted">No upcoming schedules.</p>
          )}
          {inactive.length > 0 && (
            <details className="schedule-inactive" ref={inactiveGroup} open={showInactiveByDefault}>
              <summary>
                Inactive <span>{inactive.length}</span>
                <CaretDownIcon aria-hidden="true" />
              </summary>
              <div className="schedule-list">
                {inactive.map((schedule) => (
                  <ScheduleRow
                    key={schedule.id}
                    schedule={schedule}
                    activity={activity}
                    onAsk={onAsk}
                  />
                ))}
              </div>
            </details>
          )}
        </>
      )}
      {open.length > 0 && (
        <div className="saved-plan-list open-task-list">
          {open.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </div>
      )}
      {finished.length > 0 && (
        <details className="schedule-inactive">
          <summary>
            Finished <span>{finished.length}</span>
            <CaretDownIcon aria-hidden="true" />
          </summary>
          <div className="saved-plan-list">
            {finished.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
          </div>
        </details>
      )}
      {schedules.data && <ScheduleIdeas first={empty} onAsk={onAsk} />}
    </div>
  );
}
