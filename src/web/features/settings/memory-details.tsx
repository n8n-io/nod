import { type ReactNode } from 'react';
import { ChatCircleIcon } from '../../ui/icons';
import { type MemoryArchived, type MemorySource } from '../../../shared/memory';
import { Button } from '../../ui/button';
import { formatDayLabel, useDateFormat } from '../../lib/date-format';
import { channels, reasons } from './memory-labels';

export const archivedKey = (item: MemoryArchived) => `${item.path}@${item.archived}`;

function Sources({
  sources,
  onOpenSource,
}: {
  sources: MemorySource[];
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const format = useDateFormat();
  return sources
    .toSorted((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
    .map((source) => (
      <figure key={source.id} className="memory-source">
        {source.canOpenInCurrentChat ? (
          <Button
            variant="ghost"
            size="sm"
            className="memory-source-link"
            onClick={() => onOpenSource(source.id, source.botId)}
          >
            <ChatCircleIcon size="sm" aria-hidden="true" />
            View message
          </Button>
        ) : (
          <blockquote>
            {source.quote || source.text || 'This message is no longer in your chat history.'}
          </blockquote>
        )}
        {source.at && (
          <figcaption>
            {channels[source.channel ?? 'web'] ?? source.channel} ·{' '}
            {formatDayLabel(source.at, format)}
          </figcaption>
        )}
      </figure>
    ));
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function MemoryDetails({
  children,
  dateLabel = 'Last updated',
  updated,
  sources = [],
  history = [],
  origin,
  task,
  onOpenSource,
}: {
  children?: ReactNode;
  dateLabel?: string;
  updated: string;
  sources?: MemorySource[];
  history?: MemoryArchived[];
  origin?: string;
  task?: string | null;
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const format = useDateFormat();
  return (
    <dl className="memory-facts">
      {children}
      <Fact label={dateLabel}>
        <time dateTime={updated}>{formatDayLabel(updated, format)}</time>
      </Fact>
      <Fact label={task !== undefined ? 'Original task' : 'Source'}>
        {task !== undefined ? (
          task || 'Source unavailable.'
        ) : sources.length ? (
          <Sources sources={sources} onOpenSource={onOpenSource} />
        ) : (
          origin || 'Source unavailable.'
        )}
      </Fact>
      {history.length > 0 && (
        <Fact label="Earlier versions">
          <div className="memory-history">
            {history.map((item) => (
              <p key={archivedKey(item)}>
                {reasons[item.reason]} “{item.text}” · {formatDayLabel(item.archived, format)}
              </p>
            ))}
          </div>
        </Fact>
      )}
    </dl>
  );
}
