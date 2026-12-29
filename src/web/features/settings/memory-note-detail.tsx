import { useEffect, useRef, useState } from 'react';
import {
  areaLabels,
  noteChars,
  type MemoryArchived,
  type MemoryNote,
} from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';
import { Input, Textarea } from '../../ui/input';
import { Notice } from '../../ui/notice';
import { useFocusWhen } from '../../hooks/use-focus-when';
import { errorMessage } from '../../lib/api';
import { useSettingsDraft } from '../../components/settings-drafts';
import { dayKey, formatCalendarDate, useDateFormat } from '../../lib/date-format';
import { isPrimaryModifier } from '../../lib/navigation';
import { stageLabel } from './memory-stage';
import { Fact, MemoryDetails } from './memory-details';
import { Back } from './memory-back';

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
  useFocusWhen(() => form.current?.querySelector('textarea'), mode === 'edit');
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
