import type { Schedule } from '../../../shared/contracts';
import { usePageData } from '../../hooks/use-page-data';
import { openWork } from '../../lib/open-work';
import { schedulesPath } from '../../lib/schedule-reconciliation';
import { CalendarDotsIcon } from '../../ui/common-icons';
import './schedule.css';

export function ScheduleActions({ scheduleId }: { scheduleId?: string }) {
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const schedule = scheduleId ? schedules.data?.find((item) => item.id === scheduleId) : undefined;
  return (
    <div className="message-schedule">
      <button
        type="button"
        className="message-schedule-button"
        onClick={() => openWork('schedule', schedule?.id, schedule?.botId)}
      >
        <CalendarDotsIcon aria-hidden="true" />
        {schedule ? 'See schedule' : 'See schedules'}
      </button>
    </div>
  );
}
