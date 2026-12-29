import { Tooltip } from '../../ui/tooltip';
import { LiveLine } from '../live-line';
import { TaskMark } from '../task-mark';
import type { MessageWork } from './bubble';

export function WorkLabel({ work }: { work: MessageWork }) {
  const content = (
    <>
      {work.status !== 'idle' ? (
        <TaskMark status={work.status} size={22} />
      ) : (
        work.done && <TaskMark status="done" size={22} />
      )}
      <span className="message-work-title">{work.title}</span>
      {work.status === 'working' && (
        <span className="message-work-step">
          <LiveLine item={work.live} history={false} />
        </span>
      )}
    </>
  );
  return work.onOpen ? (
    <Tooltip content="Go to task">
      <button
        type="button"
        className="message-work"
        data-status={work.status}
        onClick={work.onOpen}
      >
        {content}
      </button>
    </Tooltip>
  ) : (
    <div className="message-work" data-status={work.status}>
      {content}
    </div>
  );
}
