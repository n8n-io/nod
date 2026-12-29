import { useContext } from 'react';
import { CaretRightIcon } from '../ui/icons';
import { kept, modelOf, sameModelSelection } from './model-targets';
import { routeModel } from '../../shared/models';
import { useSchedules, useTasks } from '../hooks/use-scheduled-work';
import { useModels } from '../hooks/use-models';
import { SettingRow } from '../ui/setting-row';
import { openWork } from '../lib/open-work';
import { ChatBots } from '../lib/bots';
import { Button } from '../ui/button';

export function ModelOverrides() {
  const models = useModels();
  const schedules = useSchedules();
  const tasks = useTasks();
  const bots = useContext(ChatBots);
  const data = models.data;
  if (!data) return null;
  const botModel = (id?: string | null) =>
    kept(data, id ? bots.find((bot) => bot.id === id)?.model : undefined) ?? undefined;
  const rows = [
    ...(schedules.data ?? [])
      .filter(
        (schedule) =>
          kept(data, schedule.model) &&
          !sameModelSelection(
            schedule.model,
            routeModel(data, 'schedule', { task: botModel(schedule.botId) })?.selection,
          ),
      )
      .map((schedule) => ({
        id: schedule.id,
        title: schedule.title,
        kind: 'schedule' as const,
        botId: schedule.botId,
        model: schedule.model,
      })),
    ...(tasks.data ?? [])
      .filter(
        (task) =>
          Boolean(task.work && kept(data, task.model)) &&
          !task.closedAt &&
          !sameModelSelection(
            task.model,
            routeModel(data, task.work!, {
              task: task.scheduleModel ? undefined : botModel(task.botId),
              schedule: task.scheduleModel,
            })?.selection,
          ),
      )
      .map((task) => ({
        id: task.id,
        title: task.title,
        kind: 'task' as const,
        botId: task.botId,
        model: task.model,
      })),
  ];
  if (!rows.length) return null;
  return (
    <section className="model-overrides" aria-labelledby="model-overrides-heading">
      <div className="model-section-heading">
        <h3 id="model-overrides-heading">Schedule and task overrides</h3>
      </div>
      {rows.map((row) => (
        <SettingRow
          key={row.id}
          label={row.title}
          description={row.kind === 'task' ? 'Task' : 'Schedule'}
        >
          <Button
            type="button"
            variant="ghost"
            aria-label={`Open ${row.title}: ${modelOf(data, row.model)?.name ?? 'Model unavailable'}`}
            onClick={() => openWork(row.kind, row.id, row.botId)}
          >
            {modelOf(data, row.model)?.name ?? 'Model unavailable'}
            <CaretRightIcon size="sm" aria-hidden="true" />
          </Button>
        </SettingRow>
      ))}
    </section>
  );
}
