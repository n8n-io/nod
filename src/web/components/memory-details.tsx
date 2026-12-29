import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CheckIcon,
  CaretLeftIcon,
  ChatCircleIcon,
  PencilSimpleIcon,
  TrashIcon,
  ArrowUUpLeftIcon,
} from '../ui/icons';
import {
  areaLabels,
  noteChars,
  skillChars,
  skillDescriptionChars,
  type ArchivedLearnedSkill,
  type AddedSkill,
  type AddedSkillPreview,
  type LearnedSkill,
  type MemoryArchived,
  type MemoryNote,
  type MemorySource,
  skillTitle,
} from '../../shared/memory';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input, Textarea } from '../ui/input';
import { Notice } from '../ui/notice';
import { api, ApiError, errorMessage } from '../lib/api';
import { AddedSkillReview, SkillBody, SkillHeader } from './added-skill-review';
import { useSettingsDraft } from './settings-drafts';
import { dayKey, formatCalendarDate, formatDayLabel, useDateFormat } from '../lib/date-format';
import { isPrimaryModifier } from '../lib/navigation';
import { BackLabel, MemoryMark, archivedKey, reasons, stageLabel } from './memory-parts';

const channels: Record<string, string> = {
  web: 'Nod web',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
};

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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function MemoryDetails({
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

function Back({ onBack, disabled }: { onBack?: () => void; disabled?: boolean }) {
  const label = useContext(BackLabel);
  return onBack ? (
    <Button variant="ghost" className="memory-back" disabled={disabled} onClick={onBack}>
      <CaretLeftIcon aria-hidden="true" />
      {label}
    </Button>
  ) : null;
}

export function NoteDetail({
  note,
  history,
  onChange,
  onArchive,
  onForget,
  onBack,
  onDirtyChange,
  onOpenSource,
  startEditing,
}: {
  note: MemoryNote;
  history: MemoryArchived[];
  onChange(body: { text?: string; expires?: string | null; confirm?: true }): Promise<void>;
  onArchive(): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onDirtyChange?(dirty: boolean): void;
  onOpenSource(messageId: string, botId?: string): void;
  startEditing?: boolean;
}) {
  const format = useDateFormat();
  const [mode, setMode] = useState<'view' | 'edit' | 'forget'>(startEditing ? 'edit' : 'view');
  const [text, setText] = useState(note.text);
  const [expires, setExpires] = useState(note.expires ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const latest = useRef({ text, expires, note });
  latest.current = { text, expires, note };
  const changes =
    mode === 'edit'
      ? [
          ...(text.trim() !== note.text
            ? [{ label: 'Note text', before: note.text, after: text.trim() }]
            : []),
          ...((expires || null) !== note.expires
            ? [
                {
                  label: 'Note end date',
                  before: note.expires || 'No end date',
                  after: expires || 'No end date',
                },
              ]
            : []),
        ]
      : [];
  const dirty = changes.length > 0;
  useEffect(() => {
    onDirtyChange?.(dirty || busy);
    return () => onDirtyChange?.(false);
  }, [dirty, busy, onDirtyChange]);
  useEffect(() => {
    if (mode === 'edit') form.current?.querySelector('textarea')?.focus();
  }, [mode]);
  function discard() {
    if (busyRef.current) return;
    setText(latest.current.note.text);
    setExpires(latest.current.note.expires ?? '');
    setError('');
    setMode('view');
  }
  function edit() {
    setText(note.text);
    setExpires(note.expires ?? '');
    setError('');
    setMode('edit');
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
    if (!dirty) {
      discard();
      return true;
    }
    if (!text.trim()) {
      setError('Write a note before saving.');
      form.current?.querySelector('textarea')?.focus();
      return false;
    }
    if (!form.current?.reportValidity()) return false;
    const submitted = { text: text.trim(), expires: expires || null };
    const body = {
      ...(submitted.text !== note.text ? { text: submitted.text } : {}),
      ...(submitted.expires !== note.expires ? { expires: submitted.expires } : {}),
    };
    const saved = await run(() => onChange(body));
    if (
      saved &&
      latest.current.text.trim() === submitted.text &&
      (latest.current.expires || null) === submitted.expires
    )
      setMode('view');
    return saved;
  }
  useSettingsDraft(`memory-note:${note.path}`, { changes, busy, save: saveDraft, discard });
  return (
    <article className="memory-detail">
      <Back onBack={onBack} disabled={dirty || busy} />
      <div className="memory-detail-header">
        <h3 className="memory-item-title" tabIndex={-1}>
          {areaLabels[note.area]}
        </h3>
        {mode === 'view' && (
          <div className="memory-actions">
            <Button variant="secondary" disabled={busy} onClick={edit}>
              Edit
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void run(onArchive)}>
              Archive
            </Button>
            <Button
              variant="ghost"
              className="memory-forget"
              disabled={busy}
              onClick={() => setMode('forget')}
            >
              Forget
            </Button>
          </div>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {mode === 'forget' && (
        <div className="memory-confirm">
          <p>Forget this note and its earlier versions?</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              Forget note
            </Button>
            <Button variant="ghost" disabled={busy} onClick={discard}>
              Keep note
            </Button>
          </div>
        </div>
      )}
      {mode === 'edit' ? (
        <form
          ref={form}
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
          <Field label="Note">
            <Textarea
              value={text}
              maxLength={noteChars}
              rows={4}
              required
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <Field label="Keep until" hint="Optional. After this date, the note moves to Archived.">
            <Input
              className="memory-short-input"
              type="date"
              value={expires}
              min={expires === (note.expires ?? '') ? undefined : dayKey(Date.now(), format)}
              onChange={(event) => setExpires(event.target.value)}
            />
          </Field>
          <div className="memory-actions">
            <Button type="submit" disabled={busy || !text.trim() || !dirty}>
              Save
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={discard}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <MemoryDetails
          updated={note.updated}
          sources={note.sources}
          history={history}
          origin={
            note.learnedFrom === 'email'
              ? 'Learned from your sent email.'
              : note.edited
                ? 'Written by you.'
                : undefined
          }
          onOpenSource={onOpenSource}
        >
          <Fact label="Note">
            <p className="memory-text">{note.text}</p>
          </Fact>
          <Fact label="Status">
            <div className="memory-fact-status">
              {stageLabel[note.status]}
              {note.status !== 'stated' && (
                <Button
                  variant="secondary"
                  disabled={busy || mode !== 'view'}
                  onClick={() => void run(() => onChange({ confirm: true }))}
                >
                  Confirm
                </Button>
              )}
            </div>
          </Fact>
          {note.expires && (
            <Fact label="Keep until">{formatCalendarDate(note.expires, format)}</Fact>
          )}
        </MemoryDetails>
      )}
    </article>
  );
}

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
