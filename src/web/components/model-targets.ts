import i18n from '../lib/i18n';
import type { Schedule, Task } from '../../shared/contracts';
import type { Bot } from '../../shared/bots';
import {
  routeModel,
  type ModelLane,
  type ModelSelection,
  type ModelsResponse,
  type WorkKind,
  type WorkUsage,
} from '../../shared/models';
import { api, errorMessage } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { saveModels } from '../hooks/use-models';
import { schedulesPath } from '../lib/schedule-reconciliation';
import type { ModelTarget } from './models';

export const workUsagePath = '/api/usage/work';
export function modelOf(data: ModelsResponse, choice: ModelSelection | null | undefined) {
  return data.connections
    .find((item) => item.id === choice?.connectionId)
    ?.models.find((item) => item.id === choice?.modelId);
}

export function kept(data: ModelsResponse, choice: ModelSelection | null | undefined) {
  return choice && data.connections.some((item) => item.id === choice.connectionId) ? choice : null;
}

export function sameModelSelection(
  a: ModelSelection | null | undefined,
  b: ModelSelection | null | undefined,
) {
  return (
    a?.connectionId === b?.connectionId && a?.modelId === b?.modelId && a?.effort === b?.effort
  );
}

async function saved<T>(path: string, body: unknown, update: (value: T) => void) {
  try {
    update(await api<T>(path, { method: 'PUT', body: JSON.stringify(body) }));
    void pageDataCache.refresh(workUsagePath, true);
    return true as const;
  } catch (cause) {
    return errorMessage(cause);
  }
}

async function savedModels(path: string, body: unknown) {
  try {
    await saveModels(() =>
      api<ModelsResponse>(path, { method: 'PUT', body: JSON.stringify(body) }),
    );
    void pageDataCache.refresh(workUsagePath, true);
    return true as const;
  } catch (cause) {
    return errorMessage(cause);
  }
}

export function laneTarget(
  data: ModelsResponse,
  lane: ModelLane,
  usage: WorkUsage | undefined,
): ModelTarget {
  const value = data.routes?.[lane] ?? null;
  return {
    title: i18n.t('settings:models.schedulesAndTasksTitle'),
    value: value === 'light' ? value : kept(data, value),
    defaults: [
      { value: null, label: i18n.t('settings:models.sameAsChat'), model: data.selection },
      ...(data.light
        ? [
            {
              value: 'light' as const,
              label: i18n.t('settings:models.lightPicked'),
              model: data.light,
            },
          ]
        : []),
    ],
    usage,
    save: (route) => savedModels('/api/models/routes', { lane, route }),
  };
}

export function backupTarget(data: ModelsResponse, index: number): ModelTarget {
  const list = data.backups ?? [];
  const titles = [
    i18n.t('settings:models.backup'),
    i18n.t('settings:models.secondBackup'),
    i18n.t('settings:models.thirdBackup'),
  ];
  return {
    title: titles[index] ?? titles[0],
    value: list[index] ?? null,
    defaults:
      index < list.length
        ? [{ value: null, label: i18n.t('settings:botPanel.none'), model: null }]
        : [],
    save: (choice) => {
      const next = [...list];
      if (choice && choice !== 'light') next[index] = choice;
      else next.splice(index, 1);
      return savedModels('/api/models/backups', { backups: next });
    },
  };
}

export function scheduleTarget(
  data: ModelsResponse,
  schedule: Schedule,
  usage: WorkUsage | undefined,
): ModelTarget {
  return {
    title: i18n.t('settings:models.modelFor', { title: schedule.title }),
    value: kept(data, schedule.model),
    defaults: [
      {
        value: null,
        label: i18n.t('settings:models.sameAsSchedules'),
        model: routeModel(data, 'schedule')?.selection ?? null,
      },
    ],
    usage,
    save: (model) =>
      saved<Schedule>(
        `${schedulesPath}/${encodeURIComponent(schedule.id)}/model`,
        { model },
        (result) =>
          pageDataCache.update<Schedule[]>(
            schedulesPath,
            (items) => items?.map((item) => (item.id === result.id ? result : item)) ?? items,
          ),
      ),
  };
}

export function taskTarget(
  data: ModelsResponse,
  task: Task & { work: WorkKind },
  usage: WorkUsage | undefined,
): ModelTarget {
  return {
    title: i18n.t('settings:models.modelFor', { title: task.title }),
    value: kept(data, task.model),
    defaults: [
      {
        value: null,
        label: task.scheduleModel
          ? i18n.t('settings:models.sameAsItsSchedule')
          : i18n.t(
              task.work === 'chat'
                ? 'settings:models.sameAsChat'
                : task.work === 'schedule'
                  ? 'settings:models.sameAsSchedules'
                  : 'settings:models.sameAsBackground',
            ),
        model: routeModel(data, task.work, { schedule: task.scheduleModel })?.selection ?? null,
      },
    ],
    usage,
    save: (model) =>
      saved<Task>(`/api/tasks/${encodeURIComponent(task.id)}/model`, { model }, (result) =>
        pageDataCache.update<Task[]>(
          '/api/tasks',
          (items) => items?.map((item) => (item.id === result.id ? result : item)) ?? items,
        ),
      ),
  };
}

export function botTarget(data: ModelsResponse, bot: Bot): ModelTarget {
  return {
    title: i18n.t('settings:models.modelFor', { title: bot.name }),
    value: kept(data, bot.model),
    defaults: [],
    save: async (model) => {
      if (!model || model === 'light') return i18n.t('settings:models.chooseRequired');
      try {
        await api<Bot>(`/api/bots/${encodeURIComponent(bot.id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model }),
        });
        window.dispatchEvent(new Event('nod:bots-changed'));
        void pageDataCache.refresh(workUsagePath, true);
        return true;
      } catch (cause) {
        return errorMessage(cause);
      }
    },
  };
}
