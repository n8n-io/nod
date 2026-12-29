import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { CheckIcon, CopyIcon, ArrowUUpLeftIcon, XIcon } from '../ui/icons';
import {
  areaLabels,
  memoryAreas,
  noteChars,
  skillChars,
  skillDescriptionChars,
  type AddedSkillPreview,
  type LocalSkill,
  type MemoryArea,
  type MemoryImported,
  skillTitle,
} from '../../shared/memory';
import { memoryImportPrompt, parseMemoryImport, type ImportedNote } from '../lib/memory-import';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Field } from '../ui/field';
import { Input, Textarea } from '../ui/input';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import Select from '../ui/select';
import { api, ApiError, errorMessage } from '../lib/api';
import { AddedSkillReview } from './added-skill-review';
import { dayKey, formatNumber, useDateFormat } from '../lib/date-format';
import { clsx as cn } from 'clsx';

const noteCount = (count: number) => (count === 1 ? '1 note' : `${formatNumber(count)} notes`);

export function ImportSkill({
  onClose,
  onAdd,
}: {
  onClose(): void;
  onAdd(body: ({ text: string } | { path: string }) & { hash: string }): Promise<void>;
}) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<LocalSkill[]>([]);
  const [input, setInput] = useState<{ text: string } | { path: string }>({ text: '' });
  const [preview, setPreview] = useState<AddedSkillPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const scrolled = useRef(0);
  const usable = found.filter((skill) => !skill.problem);
  const broken = found.filter((skill) => skill.problem);
  const words = query.trim().toLowerCase();
  const shown = words
    ? usable.filter((skill) => `${skill.name ?? ''} ${skill.path}`.toLowerCase().includes(words))
    : usable;
  useEffect(() => {
    api<LocalSkill[]>('/api/memory/added-skills/local')
      .then(setFound)
      .catch(() => setFound([]));
  }, []);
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
  function review(next: { text: string } | { path: string }) {
    void run(async () => {
      const result = await api<AddedSkillPreview>('/api/memory/added-skills/preview', {
        method: 'POST',
        body: JSON.stringify(next),
      });
      setInput(next);
      setPreview(result);
    });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="memory-dialog" aria-describedby={undefined} data-analytics-private>
        <DialogTitle>
          {preview?.replaces ? 'Review update' : preview ? 'Review skill' : 'Add a skill'}
        </DialogTitle>
        {preview ? (
          <div className="memory-form">
            <AddedSkillReview preview={preview} />
            {error && <Notice>{error}</Notice>}
            <DialogActions>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setError('');
                }}
              >
                Back
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    try {
                      await onAdd({ ...input, hash: preview.hash });
                    } catch (cause) {
                      if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
                      setPreview(
                        await api<AddedSkillPreview>('/api/memory/added-skills/preview', {
                          method: 'POST',
                          body: JSON.stringify(input),
                        }),
                      );
                      throw new Error(
                        'The skill changed since you opened it. This is the new version.',
                      );
                    }
                    onClose();
                  })
                }
              >
                {preview.replaces ? 'Update skill' : 'Add skill'}
              </Button>
            </DialogActions>
          </div>
        ) : (
          <form
            className="memory-form"
            onSubmit={(event) => {
              event.preventDefault();
              review({ text });
            }}
          >
            {usable.length > 0 && (
              <Field label="Skills on this computer">
                {usable.length > 8 && (
                  <SearchField
                    type="search"
                    placeholder="Search"
                    aria-label="Search skills on this computer"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onClear={() => setQuery('')}
                  />
                )}
                <div
                  className="memory-local-skills"
                  ref={(list) => {
                    if (list) list.scrollTop = scrolled.current;
                  }}
                  onScroll={(event) => {
                    scrolled.current = event.currentTarget.scrollTop;
                  }}
                >
                  {shown.map((skill) => (
                    <Button
                      key={skill.path}
                      type="button"
                      variant="secondary"
                      className="memory-local-skill"
                      disabled={busy || skill.added}
                      onClick={() => review({ path: skill.path })}
                    >
                      <span>{skillTitle(skill.name!)}</span>
                      <span className="memory-row-meta">
                        {skill.added
                          ? 'Added'
                          : skill.changed
                            ? 'Changed since you added it'
                            : skill.replaces
                              ? 'Same name as a skill you added'
                              : skill.path.split('/').slice(0, 3).join('/')}
                      </span>
                    </Button>
                  ))}
                  {shown.length === 0 && <p className="memory-meta">No skill matches.</p>}
                </div>
              </Field>
            )}
            {broken.length > 0 && (
              <details className="memory-local-broken">
                <summary className="memory-meta">
                  {broken.length === 1
                    ? '1 file Nod can’t add'
                    : `${broken.length} files Nod can’t add`}
                </summary>
                <ul>
                  {broken.map((skill) => (
                    <li key={skill.path} className="memory-meta">
                      <span>{skill.path}</span> {skill.problem}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <Field label="Paste a SKILL.md or another agent’s skill">
              <Textarea
                className="memory-skill-body"
                value={text}
                rows={usable.length ? 6 : 12}
                autoFocus
                onChange={(event) => setText(event.target.value)}
              />
            </Field>
            {error && <Notice>{error}</Notice>}
            <DialogActions>
              <Button type="submit" disabled={busy || !text.trim()}>
                Review
              </Button>
            </DialogActions>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AddSkill({
  onClose,
  onAdd,
}: {
  onClose(): void;
  onAdd(body: { title: string; description: string; body: string }): Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onAdd({ title: title.trim(), description: description.trim(), body: body.trim() });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="memory-dialog" aria-describedby={undefined} data-analytics-private>
        <DialogTitle>New skill</DialogTitle>
        <form className="memory-form" onSubmit={submit}>
          <Field label="Name">
            <Input
              value={title}
              maxLength={64}
              placeholder="Supplier statement download"
              required
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label="When to use it">
            <Input
              value={description}
              maxLength={skillDescriptionChars}
              placeholder="Use when I ask for a supplier statement"
              required
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field label="Steps">
            <Textarea
              className="memory-skill-body"
              value={body}
              maxLength={skillChars}
              rows={10}
              required
              onChange={(event) => setBody(event.target.value)}
            />
          </Field>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button
              type="submit"
              disabled={busy || !title.trim() || !description.trim() || !body.trim()}
            >
              Save skill
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddNote({
  onClose,
  onAdd,
  returnFocus,
}: {
  onClose(): void;
  returnFocus: React.RefObject<HTMLButtonElement | null>;
  onAdd(body: { area: MemoryArea; text: string; expires?: string }): Promise<void>;
}) {
  const format = useDateFormat();
  const [area, setArea] = useState<MemoryArea>('about');
  const [text, setText] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onAdd({ area, text: text.trim(), ...(expires ? { expires } : {}) });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="memory-dialog"
        data-analytics-private
        finalFocus={() => (returnFocus.current?.isConnected ? returnFocus.current : false)}
      >
        <DialogTitle>Add a note</DialogTitle>
        <form className="memory-form" onSubmit={submit}>
          <Field label="Note">
            <Textarea
              value={text}
              maxLength={noteChars}
              rows={3}
              placeholder="I prefer an aisle seat"
              autoFocus
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <Field label="Category">
            <Select
              className="memory-short-input"
              options={memoryAreas.map((value) => ({ value, label: areaLabels[value] }))}
              value={area}
              onValueChange={setArea}
            />
          </Field>
          <Field label="Keep until" hint="Optional. After this date, the note moves to Archived.">
            <Input
              className="memory-short-input"
              type="date"
              value={expires}
              min={dayKey(Date.now(), format)}
              onChange={(event) => setExpires(event.target.value)}
            />
          </Field>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !text.trim()}>
              {busy ? 'Adding…' : 'Add note'}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ImportNotes({
  onClose,
  onFinish,
  onImport,
  onSkills,
}: {
  onClose(): void;
  onFinish(): void;
  onSkills?(): void;
  onImport(notes: ImportedNote[]): Promise<MemoryImported | undefined>;
}) {
  const answer = useRef<HTMLTextAreaElement>(null);
  const prompt = useRef<HTMLPreElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<MemoryImported>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const notes = parseMemoryImport(text);
  const kept = notes.filter((_, index) => !removed.has(index));
  async function copy() {
    setError('');
    try {
      await navigator.clipboard.writeText(memoryImportPrompt);
      setCopied(true);
      answer.current?.focus();
    } catch {
      if (prompt.current) window.getSelection()?.selectAllChildren(prompt.current);
      setError('Could not copy to the clipboard. The prompt is selected, so copy it yourself.');
    }
  }
  function change(event: ChangeEvent<HTMLTextAreaElement>) {
    const value = event.target.value;
    setText(value);
    setRemoved(new Set());
    if (
      (event.nativeEvent as InputEvent).inputType === 'insertFromPaste' &&
      parseMemoryImport(value).length
    )
      setReviewing(true);
  }
  function toggle(index: number) {
    const next = new Set(removed);
    if (!next.delete(index)) next.add(index);
    setRemoved(next);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reviewing) return setReviewing(true);
    setBusy(true);
    setError('');
    try {
      setResult(await onImport(kept));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="memory-dialog memory-import"
        data-analytics-private
        initialFocus={copyButton}
      >
        <DialogTitle>
          {!result ? 'Import memory' : result.added ? 'Memory imported' : 'Nothing new to add'}
        </DialogTitle>
        <DialogDescription>
          {result
            ? [
                result.added
                  ? `Nod now knows ${formatNumber(result.added)} more ${result.added === 1 ? 'thing' : 'things'} about you.`
                  : '',
                result.existing
                  ? `${formatNumber(result.existing)} ${result.existing === 1 ? 'was' : 'were'} already saved.`
                  : '',
                result.skipped
                  ? `${formatNumber(result.skipped)} looked like a password or card number, so Nod left ${result.skipped === 1 ? 'it' : 'them'} out.`
                  : '',
              ]
                .filter(Boolean)
                .join(' ')
            : reviewing
              ? 'Remove anything you don’t want Nod to keep.'
              : 'Copy this prompt into ChatGPT, Claude or Gemini, then paste its answer below.'}
        </DialogDescription>
        {!result && !reviewing && onSkills && (
          <p className="memory-meta">
            Adding a skill from another agent?{' '}
            <button type="button" className="text-link" onClick={onSkills}>
              Import a skill
            </button>
          </p>
        )}
        {result ? (
          <DialogActions>
            <Button autoFocus onClick={onFinish}>
              Continue using Nod
            </Button>
          </DialogActions>
        ) : (
          <form className="memory-form" onSubmit={submit}>
            {reviewing ? (
              <div className="memory-import-review">
                {memoryAreas.map((area) => {
                  const group = notes.flatMap((note, index) =>
                    note.area === area ? [{ ...note, index }] : [],
                  );
                  return group.length ? (
                    <section key={area} className="memory-group">
                      <h3>{areaLabels[area]}</h3>
                      <ul>
                        {group.map((note) => {
                          const gone = removed.has(note.index);
                          return (
                            <li
                              key={note.index}
                              className={cn('memory-import-note', gone && 'is-removed')}
                            >
                              <span>{note.text}</span>
                              <Button
                                type="button"
                                variant="ghost"
                                square
                                disabled={busy}
                                aria-label={`${gone ? 'Keep' : 'Remove'} “${note.text}”`}
                                title={gone ? 'Keep' : 'Remove'}
                                onClick={() => toggle(note.index)}
                              >
                                {gone ? (
                                  <ArrowUUpLeftIcon size="sm" aria-hidden="true" />
                                ) : (
                                  <XIcon size="sm" aria-hidden="true" />
                                )}
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ) : null;
                })}
              </div>
            ) : (
              <>
                <div className="memory-import-prompt">
                  <pre ref={prompt} tabIndex={0} role="region" aria-label="Prompt">
                    {memoryImportPrompt}
                  </pre>
                  <Button
                    ref={copyButton}
                    type="button"
                    variant="secondary"
                    onClick={() => void copy()}
                  >
                    {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                    {copied ? 'Copied' : 'Copy prompt'}
                  </Button>
                </div>
                <textarea
                  ref={answer}
                  className="input"
                  value={text}
                  rows={4}
                  placeholder="Paste the answer here"
                  aria-label="Answer"
                  onChange={change}
                />
              </>
            )}
            {error && <Notice>{error}</Notice>}
            {(reviewing || text.trim()) && (
              <DialogActions>
                {reviewing && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setReviewing(false);
                      requestAnimationFrame(() => answer.current?.focus());
                    }}
                  >
                    Back
                  </Button>
                )}
                <Button type="submit" disabled={busy || !kept.length}>
                  {!kept.length
                    ? reviewing
                      ? 'Import'
                      : 'Review notes'
                    : `${reviewing ? 'Import' : 'Review'} ${noteCount(kept.length)}`}
                </Button>
              </DialogActions>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
