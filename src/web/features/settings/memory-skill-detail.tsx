import { useEffect, useRef, useState } from 'react';
import { PencilSimpleIcon, ArrowUUpLeftIcon } from '../../ui/icons';
import { skillChars, skillDescriptionChars, type LearnedSkill } from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';
import { Input, Textarea } from '../../ui/input';
import { Notice } from '../../ui/notice';
import { errorMessage } from '../../lib/api';
import { SkillBody, SkillHeader } from './added-skill-review';
import { useSettingsDraft } from '../../components/settings-drafts';
import { isPrimaryModifier } from '../../lib/navigation';
import { MemoryMark } from './memory-mark';
import { MemoryDetails } from './memory-details';
import { Back } from './memory-back';

export function SkillDetail({
  skill,
  onChange,
  onRestore,
  onForget,
  onBack,
  onDirtyChange,
  onOpenSource,
}: {
  skill: LearnedSkill;
  onChange(body: { description: string; body: string }): Promise<void>;
  onRestore(version: number): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onDirtyChange?(dirty: boolean): void;
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'forget'>('view');
  const [description, setDescription] = useState(skill.description);
  const [body, setBody] = useState(skill.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const latest = useRef({ description, body, skill });
  latest.current = { description, body, skill };
  const changes =
    mode === 'edit'
      ? [
          ...(description.trim() !== skill.description
            ? [{ label: 'Skill description', before: skill.description, after: description.trim() }]
            : []),
          ...(body.trim() !== skill.body
            ? [{ label: 'Skill steps', before: skill.body, after: body.trim() }]
            : []),
        ]
      : [];
  const dirty = changes.length > 0;
  useEffect(() => {
    onDirtyChange?.(dirty || busy);
    return () => onDirtyChange?.(false);
  }, [dirty, busy, onDirtyChange]);
  function discard() {
    if (busyRef.current) return;
    setDescription(latest.current.skill.description);
    setBody(latest.current.skill.body);
    setError('');
    setMode('view');
  }
  async function run(action: () => Promise<void>) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function saveDraft() {
    if (busyRef.current) return false;
    if (!description.trim() || !body.trim()) {
      setError('Add a description and steps before saving.');
      return false;
    }
    if (!dirty) {
      discard();
      return true;
    }
    const submitted = { description: description.trim(), body: body.trim() };
    const saved = await run(() => onChange(submitted));
    if (
      saved &&
      latest.current.description.trim() === submitted.description &&
      latest.current.body.trim() === submitted.body
    )
      setMode('view');
    return saved;
  }
  useSettingsDraft(`memory-skill:${skill.name}`, { changes, busy, save: saveDraft, discard });
  return (
    <article className="memory-detail">
      <Back onBack={onBack} disabled={dirty || busy} />
      <p className="memory-status">
        <MemoryMark stage="skills" />
        {skill.overlayFor ? `Overlay for ${skill.overlayFor}` : 'Skill'}
        {skill.version ? ` · v${skill.version}` : ''}
        {skill.stale ? ' · Needs review' : ''}
      </p>
      {mode === 'edit' ? (
        <form
          className="memory-form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveDraft();
          }}
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            if (event.key === 'Escape' && !busy) {
              event.preventDefault();
              event.stopPropagation();
              if (!dirty) discard();
            }
            if (
              event.key === 'Enter' &&
              isPrimaryModifier(event) &&
              !event.altKey &&
              !event.shiftKey &&
              !event.repeat
            ) {
              event.preventDefault();
              if (!busy) event.currentTarget.requestSubmit();
            }
          }}
        >
          <Field label="When to use it">
            <Input
              value={description}
              maxLength={skillDescriptionChars}
              required
              autoFocus
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field label="Steps">
            <Textarea
              className="memory-skill-body"
              value={body}
              maxLength={skillChars}
              rows={12}
              required
              onChange={(event) => setBody(event.target.value)}
            />
          </Field>
          <div className="memory-actions">
            <Button type="submit" disabled={busy || !description.trim() || !body.trim() || !dirty}>
              Save
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={discard}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <SkillHeader name={skill.name} description={skill.description} />
          <SkillBody text={skill.body} />
        </>
      )}
      {error && <Notice>{error}</Notice>}
      {mode === 'forget' ? (
        <div className="memory-confirm">
          <p>Forget this skill?</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              Forget skill
            </Button>
            <Button variant="ghost" disabled={busy} onClick={discard}>
              Keep skill
            </Button>
          </div>
        </div>
      ) : (
        mode === 'view' && (
          <div className="memory-actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setDescription(skill.description);
                setBody(skill.body);
                setMode('edit');
              }}
            >
              <PencilSimpleIcon size="nav" aria-hidden="true" />
              Edit skill
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setMode('forget')}>
              Forget skill
            </Button>
            {skill.history && skill.history.length > 0 && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void run(() => onRestore(skill.history!.at(-1)!.version))}
              >
                <ArrowUUpLeftIcon aria-hidden="true" />
                Restore v{skill.history.at(-1)!.version}
              </Button>
            )}
          </div>
        )
      )}
      {mode === 'view' && (
        <MemoryDetails updated={skill.updated} task={skill.task} onOpenSource={onOpenSource} />
      )}
    </article>
  );
}
