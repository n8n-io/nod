import { scheduleListSchema } from '../../shared/schedule-entries';
import { taskListSchema } from '../../shared/task-entries';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { usePageData } from './use-page-data';

export function useSchedules() {
  return usePageData(schedulesPath, scheduleListSchema);
}

export function useTasks() {
  return usePageData('/api/tasks', taskListSchema);
}
