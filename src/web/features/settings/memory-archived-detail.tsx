import { useRef, useState } from 'react';
import {
  areaLabels,
  type ArchivedLearnedSkill,
  type MemoryArchived,
  skillTitle,
} from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Notice } from '../../ui/notice';
import { errorMessage } from '../../lib/api';
import { SkillBody } from './added-skill-review';
import { reasons } from './memory-labels';
import { Fact, MemoryDetails } from './memory-details';
import { Back } from './memory-back';

export function ArchivedDetail({
  item,
  onRestore,
  onForget,
  onBack,
  onOpenSource,
}: {
  item: MemoryArchived | ArchivedLearnedSkill;
  onRestore(): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const noun = 'name' in item ? 'skill' : 'note';
  const [busy, setBusy] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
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
  return (
    <article className="memory-detail">
      <Back onBack={onBack} disabled={busy} />
      <div className="memory-detail-header">
        <h3 className="memory-item-title" tabIndex={-1}>
          {'name' in item ? skillTitle(item.name) : areaLabels[item.area]}
        </h3>
        {!forgetting && (
          <div className="memory-actions">
            <Button variant="secondary" disabled={busy} onClick={() => void run(onRestore)}>
              Bring back
            </Button>
            <Button
              variant="ghost"
              className="memory-forget"
              disabled={busy}
              onClick={() => setForgetting(true)}
            >
              Forget
            </Button>
          </div>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {forgetting && (
        <div className="memory-confirm">
          <p>Forget this archived {noun}?</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              Forget {noun}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setForgetting(false)}>
              Keep {noun}
            </Button>
          </div>
        </div>
      )}
      {'name' in item ? (
        <>
          <p className="memory-meta">Moved here when Nod had 40 skills. {item.description}</p>
          <SkillBody text={item.body} />
        </>
      ) : (
        <MemoryDetails
          dateLabel="Archived"
          updated={item.archived}
          sources={item.sources}
          onOpenSource={onOpenSource}
        >
          <Fact label="Note">
            <p className="memory-text">{item.text}</p>
          </Fact>
          <Fact label="Reason">{reasons[item.reason]}</Fact>
        </MemoryDetails>
      )}
    </article>
  );
}
