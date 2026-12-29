import type { Task } from '../../shared/contracts';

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
