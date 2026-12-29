import type { Schedule, Task } from '../../shared/contracts';

export const schedulesPath = '/api/schedules';

const closed = (task: Task) => task.status === 'done' || task.status === 'cancelled';
const rank = (task: Task) =>
  task.status === 'needs_you'
    ? 0
    : task.status === 'failed'
      ? 1
      : task.status === 'working'
        ? 2
        : 3;
function today(value: string | null) {
  if (!value) return false;
  const day = new Date(value);
  const now = new Date();
  return day.toDateString() === now.toDateString();
}

export function sortWork(tasks: Task[], botId?: string) {
  const own = tasks.filter((task) =>
    botId ? task.botId === botId : !task.botId || task.delegation,
  );
  const open = own
    .filter((task) => !closed(task))
    .sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
  const done = own
    .filter(closed)
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  return { open, done, doneToday: done.filter((task) => today(task.closedAt)) };
}

export function sortSchedules(schedules: Schedule[], botId?: string) {
  const own = schedules.filter((item) => (botId ? item.botId === botId : !item.botId));
  const upcoming = own
    .filter((item) => item.enabled && item.nextRun)
    .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!) || a.id.localeCompare(b.id));
  return { upcoming, inactive: own.filter((item) => !upcoming.includes(item)) };
}
