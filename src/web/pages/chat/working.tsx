import type { Activity, Task } from '../../../shared/contracts';
import { taskHeadline } from '../../../shared/task-status';
import { BotAvatar, NodAvatar } from '../../components/bot-avatar';
import { usePanel } from '../../components/bots';
import { LiveLine } from '../../components/live-line';
import type { Bot } from '../../lib/bots';
import { Tooltip } from '../../ui/tooltip';
import './working.css';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

const asksYou = (task: Task) => task.status === 'needs_you' || task.status === 'failed';
const askWords = (task: Task, t: TFunction) =>
  task.status === 'failed'
    ? t('common:chat.taskFailed', { title: task.title })
    : t('common:chat.taskNeedsYou', { title: task.title });

export function openTask(task: Task, botId?: string) {
  const opened = !window.dispatchEvent(
    new CustomEvent('nod:open-task', { detail: { taskId: task.id }, cancelable: true }),
  );
  if (!opened && task.messageId)
    window.dispatchEvent(
      new CustomEvent('nod:focus-message', {
        detail: { messageId: task.messageId, taskId: task.id, ...(botId ? { botId } : {}) },
      }),
    );
}

function TaskBadge({ tasks }: { tasks: Task[] }) {
  const { t } = useTranslation('common');
  const panel = usePanel();
  const asking = tasks.find(asksYou);
  const words = asking
    ? askWords(asking, t)
    : tasks.length === 1
      ? t('common:chat.taskRunning', { title: tasks[0]!.title })
      : t('common:chat.tasksRunning', { count: tasks.length });
  return (
    <Tooltip content={words}>
      <button
        type="button"
        className="working-badge"
        data-needs={asking ? true : undefined}
        aria-label={t('common:chat.showTasksAria', { words })}
        aria-expanded={panel.shown}
        aria-controls="bot-panel"
        onClick={panel.toggle}
      >
        {asking ? '?' : tasks.length}
      </button>
    </Tooltip>
  );
}

function WorkingAvatar({ chat, tasks = [] }: { chat?: Bot; tasks?: Task[] }) {
  return (
    <span className="working-avatar">
      {chat ? (
        <BotAvatar name={chat.name} avatar={chat.avatar} size="md" state="thinking" />
      ) : (
        <NodAvatar size="md" state="thinking" />
      )}
      {tasks.length > 0 && (
        <TaskBadge key={tasks.map((task) => `${task.id}:${asksYou(task)}`).join()} tasks={tasks} />
      )}
    </span>
  );
}

function TaskLine({ task, item, bot }: { task: Task; item?: Activity; bot?: Bot }) {
  const { t } = useTranslation('common');
  const asking = asksYou(task);
  const step = asking ? taskHeadline(task) : item?.step || task.now;
  return (
    <Tooltip content={t('common:chat.goToTask')}>
      <button
        type="button"
        className={`working-task${asking ? '' : ' live-line-current'}`}
        data-needs={asking ? true : undefined}
        onClick={() => openTask(task, bot?.id)}
      >
        <span className="working-task-title">{asking ? askWords(task, t) : task.title}</span>
        {step && <span className="working-task-step"> · {step}</span>}
      </button>
    </Tooltip>
  );
}

export function Working({
  bot,
  items = [],
  tasks = [],
  label,
  sending = false,
  writing = false,
  quiet = true,
}: {
  bot?: Bot;
  items?: Activity[];
  tasks?: Task[];
  label?: string;
  sending?: boolean;
  writing?: boolean;
  quiet?: boolean;
}) {
  const { t } = useTranslation('common');

  const found = items.find((item) => !item.background && !item.taskId);
  const chat = found?.doing === 'queued' ? undefined : found;
  const thinking = !writing && (Boolean(found) || sending);
  const receipt = items.some((item) => !item.background && !item.taskId && item.received)
    ? t('common:liveLine.gotMessage')
    : null;
  const lead = tasks[0];
  if (!thinking && !label && !receipt && !writing && lead)
    return (
      <div className={t('common:trace.thinking')}>
        <WorkingAvatar chat={bot} tasks={tasks.slice(1)} />
        <div className="working-details">
          <div className="working-text">
            <TaskLine task={lead} item={items.find((item) => item.taskId === lead.id)} bot={bot} />
          </div>
        </div>
      </div>
    );
  if (!thinking && !label && !receipt && !found) return null;
  return (
    <div className={t('common:trace.thinking')} hidden={!thinking && !label && !receipt}>
      <WorkingAvatar chat={bot} tasks={tasks} />
      <div className="working-details">
        <div className="working-text">
          <div className="working-line" hidden={!thinking}>
            <LiveLine item={chat} quiet={quiet && thinking} clipped />
          </div>
          {!thinking && (
            <span className="working-line live-line-current" role="status">
              {label ?? receipt}
            </span>
          )}
        </div>
        {thinking && receipt && (
          <span className="working-receipt" role="status">
            {receipt}
          </span>
        )}
      </div>
    </div>
  );
}
