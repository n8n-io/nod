import { useRef, useState } from 'react';
import { type MemoryNote } from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Notice } from '../../ui/notice';
import { errorMessage } from '../../lib/api';
import { formatDayLabel, formatNumber, useDateFormat } from '../../lib/date-format';

export function ReviewCard({
  note,
  queued,
  disabled,
  onKeep,
  onEdit,
  onForget,
  onLater,
}: {
  note: MemoryNote;
  queued: number;
  disabled: boolean;
  onKeep(): Promise<void>;
  onEdit(): void;
  onForget(): Promise<void>;
  onLater(): void;
}) {
  const format = useDateFormat();
  const [forgetting, setForgetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const heard = note.sources.map((source) => source.at).find(Boolean) ?? note.updated;
  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const locked = disabled || busy;
  return (
    <section className="memory-review" aria-labelledby="memory-review-title">
      <div className="memory-review-header">
        <h3 id="memory-review-title">
          Nod isn’t sure about this
          <span> · {queued === 1 ? '1 to check' : `1 of ${formatNumber(queued)} to check`}</span>
        </h3>
        <Button variant="ghost" disabled={locked} onClick={onLater}>
          Later
        </Button>
      </div>
      <p className="memory-review-text">{note.text}</p>
      <p className="memory-review-hint">
        You mentioned it once, {formatDayLabel(heard, format)}. Is it right?
      </p>
      {error && <Notice>{error}</Notice>}
      {forgetting ? (
        <div className="memory-confirm">
          <p>Forget this and its earlier versions? This can’t be undone.</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={locked} onClick={() => void run(onForget)}>
              Forget
            </Button>
            <Button variant="ghost" disabled={locked} onClick={() => setForgetting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="memory-actions">
          <Button disabled={locked} onClick={() => void run(onKeep)}>
            Yes, keep it
          </Button>
          <Button variant="ghost" disabled={locked} onClick={onEdit}>
            Edit
          </Button>
          <Button
            variant="ghost"
            className="memory-forget"
            disabled={locked}
            onClick={() => setForgetting(true)}
          >
            Forget
          </Button>
        </div>
      )}
    </section>
  );
}
