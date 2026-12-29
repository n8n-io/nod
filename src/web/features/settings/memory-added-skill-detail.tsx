import { useState } from 'react';
import { CheckIcon, TrashIcon } from '../../ui/icons';
import { type AddedSkill, type AddedSkillPreview } from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Notice } from '../../ui/notice';
import { api, ApiError, errorMessage } from '../../lib/api';
import { AddedSkillReview, SkillBody, SkillHeader } from './added-skill-review';
import { MemoryMark } from './memory-mark';
import { Back } from './memory-back';

export function AddedSkillDetail({
  skill,
  onBack,
  onConfirm,
  onForget,
  onUpdate,
}: {
  skill: AddedSkill;
  onBack?: () => void;
  onConfirm(): Promise<void>;
  onForget(): Promise<void>;
  onUpdate(hash: string): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [error, setError] = useState('');
  const [update, setUpdate] = useState<AddedSkillPreview | null>(null);
  const checkable = /^(https:|~\/)/.test(skill.source);
  const check = () =>
    api<AddedSkillPreview>('/api/memory/added-skills/preview', {
      method: 'POST',
      body: JSON.stringify({ name: skill.name }),
    });
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="memory-detail">
      <Back onBack={onBack} disabled={busy} />
      <p className="memory-status">
        <MemoryMark stage="skills" />
        Added skill
      </p>
      {!update && (
        <>
          <SkillHeader name={skill.name} description={skill.description} source={skill.source} />
        </>
      )}
      {!skill.inUse && (
        <Notice>
          This skill changed outside Nod. Nod won’t use it until you read it and confirm.
        </Notice>
      )}
      {update ? (
        <div className="memory-form">
          <AddedSkillReview preview={update} />
        </div>
      ) : (
        <SkillBody text={skill.body} />
      )}
      {error && <Notice>{error}</Notice>}
      {update ? (
        <div className="memory-actions">
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                try {
                  await onUpdate(update.hash);
                  setUpdate(null);
                } catch (cause) {
                  if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
                  setUpdate(await check());
                  throw new Error(
                    'The skill changed since you opened it. This is the new version.',
                  );
                }
              })
            }
          >
            Update skill
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setUpdate(null);
              setError('');
            }}
          >
            Cancel
          </Button>
        </div>
      ) : forgetting ? (
        <div className="memory-confirm">
          <p>Forget this skill?</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              Forget skill
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setForgetting(false)}>
              Keep skill
            </Button>
          </div>
        </div>
      ) : (
        <div className="memory-actions">
          {!skill.inUse && (
            <Button disabled={busy} onClick={() => void run(onConfirm)}>
              <CheckIcon aria-hidden="true" />
              Use this skill
            </Button>
          )}
          {checkable && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void run(async () => setUpdate(await check()))}
            >
              Check for update
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={() => setForgetting(true)}>
            <TrashIcon aria-hidden="true" />
            Forget skill
          </Button>
        </div>
      )}
    </article>
  );
}
