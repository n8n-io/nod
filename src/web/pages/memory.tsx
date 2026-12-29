import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  CheckIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CopyIcon,
  TrayArrowDownIcon,
  ChatCircleIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  ArrowUUpLeftIcon,
  XIcon,
} from '../ui/icons';
import {
  areaLabels,
  memoryAreas,
  noteChars,
  skillChars,
  skillDescriptionChars,
  type ArchivedLearnedSkill,
  type AddedSkill,
  type AddedSkillPreview,
  type LearnedSkill,
  type LocalSkill,
  type MemoryArchived,
  type MemoryArea,
  type MemoryImported,
  type MemoryNote,
  type MemorySource,
  type MemoryStatus,
  type MemoryUpdate,
  type MemoryView,
  skillTitle,
} from '../../shared/memory';
import { memoryImportPrompt, parseMemoryImport, type ImportedNote } from '../lib/memory-import';
import { Switch } from '../ui/switch';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Field } from '../ui/field';
import { Input, Textarea } from '../ui/input';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import Select from '../ui/select';
import { SettingRow } from '../ui/setting-row';
import { useHistoryEntry } from '../hooks/use-history-entry';
import { usePageData } from '../hooks/use-page-data';
import { api, ApiError, errorMessage } from '../lib/api';
import { downloadExport } from '../lib/download';
import { Tooltip } from '../ui/tooltip';
import { AddedSkillReview, SkillBody, SkillHeader } from '../components/added-skill-review';
import { useSettingsDraft } from '../components/settings-drafts';
import {
  dayKey,
  formatCalendarDate,
  formatDayLabel,
  formatNumber,
  useDateFormat,
} from '../lib/date-format';
import { clsx as cn } from 'clsx';
import { confirmNavigation, isPrimaryModifier } from '../lib/navigation';
import './memory.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

type Stage = MemoryStatus | 'archive' | 'skills';
type Selection =
  | { note: string }
  | { archived: string }
  | { skill: string }
  | { addedSkill: string }
  | { archivedSkill: string }
  | null;

export type MemoryNavigationState = {
  stage: Stage | null;
  query: string;
  selection: Selection;
};

type Section = 'notes' | 'skills';

const stageLabel: Record<MemoryStatus, string> = {
  tentative: 'settings:memory.stageTentative',
  observed: 'settings:memory.stageLearned',
  stated: 'settings:memory.stageConfirmed',
};
const skillStages: Array<{ id: Stage; label: string; hint: string }> = [
  {
    id: 'skills',
    label: 'settings:memory.stageActive',
    hint: 'settings:memory.hintActive',
  },
  {
    id: 'archive',
    label: 'settings:memory.stageDisabled',
    hint: 'settings:memory.hintDisabled',
  },
];
const reasons: Record<MemoryArchived['reason'], string> = {
  superseded: 'settings:memory.reasonSuperseded',
  merged: 'settings:memory.reasonMerged',
  duplicate: 'settings:memory.reasonDuplicate',
  expired: 'settings:memory.reasonExpired',
  stale: 'settings:memory.reasonStale',
  obsolete: 'settings:memory.reasonObsolete',
  contradicted: 'settings:memory.reasonContradicted',
  manual: 'settings:memory.reasonManual',
};
const channels: Record<string, string> = {
  web: 'Nod web',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
};

const archivedKey = (item: MemoryArchived) => `${item.path}@${item.archived}`;
const archivedSkillKey = (item: ArchivedLearnedSkill) => `${item.name}@${item.archived}`;

function MemoryMark({ stage }: { stage: Stage }) {
  return (
    <svg className={cn('memory-mark', stage)} viewBox="0 0 16 16" aria-hidden="true">
      <circle className="memory-mark-ring" cx="8" cy="8" r="5.5" />
      {stage === 'observed' && <path className="memory-mark-fill" d="M8 2.5a5.5 5.5 0 0 0 0 11z" />}
      {stage === 'archive' && <path className="memory-mark-cross" d="M4.1 11.9l7.8-7.8" />}
      {stage === 'skills' && <path className="memory-mark-cross" d="M5.5 6.5h5M5.5 9.5h5" />}
    </svg>
  );
}

function Stages({
  counts,
  selected,
  onSelect,
  disabled,
}: {
  counts: Record<Stage, number>;
  selected: Stage | null;
  onSelect(stage: Stage | null): void;
  disabled?: boolean;
}) {
  const { t } = useTranslation('common');

  return (
    <ToggleGroup
      className="memory-stages"
      aria-label={t('settings:memory.filterStatus')}
      value={[selected ?? 'skills']}
      disabled={disabled}
      onValueChange={([value]) => onSelect(value ?? null)}
    >
      {skillStages.map((stage) => (
        <Tooltip key={stage.id} content={t(stage.hint)}>
          <Toggle value={stage.id} className="memory-stage">
            <MemoryMark stage={stage.id} />
            {t(stage.label)}
            <span className="memory-stage-count">{counts[stage.id]}</span>
          </Toggle>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}

function Sources({
  sources,
  onOpenSource,
}: {
  sources: MemorySource[];
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const { t } = useTranslation('common');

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
            {t('settings:memory.viewMessage')}
          </Button>
        ) : (
          <blockquote>{source.quote || source.text || t('settings:memory.messageGone')}</blockquote>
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
  dateLabel = i18n.t('common:prepared.lastUpdated'),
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
  const { t } = useTranslation('common');

  const format = useDateFormat();
  return (
    <dl className="memory-facts">
      {children}
      <Fact label={dateLabel}>
        <time dateTime={updated}>{formatDayLabel(updated, format)}</time>
      </Fact>
      <Fact label={task !== undefined ? t('settings:memory.originalTask') : 'Source'}>
        {task !== undefined ? (
          task || t('settings:memory.sourceUnavailable')
        ) : sources.length ? (
          <Sources sources={sources} onOpenSource={onOpenSource} />
        ) : (
          origin || t('settings:memory.sourceUnavailable')
        )}
      </Fact>
      {history.length > 0 && (
        <Fact label={t('settings:memory.earlierVersions')}>
          <div className="memory-history">
            {history.map((item) => (
              <p key={archivedKey(item)}>
                {i18n.t(reasons[item.reason])} “{item.text}” ·{' '}
                {formatDayLabel(item.archived, format)}
              </p>
            ))}
          </div>
        </Fact>
      )}
    </dl>
  );
}

const BackLabel = createContext<string | null>(null);

function Back({ onBack, disabled }: { onBack?: () => void; disabled?: boolean }) {
  const { t } = useTranslation('common');
  const label = useContext(BackLabel) ?? t('settings:sections.memory');
  return onBack ? (
    <Button variant="ghost" className="memory-back" disabled={disabled} onClick={onBack}>
      <CaretLeftIcon aria-hidden="true" />
      {label}
    </Button>
  ) : null;
}

function scrollParent(element: HTMLElement | null) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

function NoteDetail({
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
  const { t } = useTranslation('common');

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
            ? [{ label: t('settings:memory.noteTextLabel'), before: note.text, after: text.trim() }]
            : []),
          ...((expires || null) !== note.expires
            ? [
                {
                  label: t('settings:memory.noteEndDateLabel'),
                  before: note.expires || t('settings:memory.noEndDate'),
                  after: expires || t('settings:memory.noEndDate'),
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
      setError(i18n.t('settings:memory.writeNoteFirst'));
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
              {t('common:edit')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void run(onArchive)}>
              {t('settings:memory.archiveNote')}
            </Button>
            <Button
              variant="ghost"
              className="memory-forget"
              disabled={busy}
              onClick={() => setMode('forget')}
            >
              {t('settings:memory.forget')}
            </Button>
          </div>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {mode === 'forget' && (
        <div className="memory-confirm">
          <p>{t('settings:memory.forgetNoteConfirm')}</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              {t('settings:memory.forgetNote')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={discard}>
              {t('settings:memory.keepNote')}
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
          <Field label={t('settings:memory.noteField')}>
            <Textarea
              value={text}
              maxLength={noteChars}
              rows={4}
              required
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <Field label={t('settings:memory.keepUntil')} hint={t('settings:memory.keepUntilHint')}>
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
              {t('common:save')}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={discard}>
              {t('common:cancel')}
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
              ? t('settings:memory.learnedFromEmail')
              : note.edited
                ? t('settings:memory.writtenByYou')
                : undefined
          }
          onOpenSource={onOpenSource}
        >
          <Fact label={t('settings:memory.noteField')}>
            <p className="memory-text">{note.text}</p>
          </Fact>
          <Fact label={t('settings:memory.status')}>
            <div className="memory-fact-status">
              {i18n.t(stageLabel[note.status])}
              {note.status !== 'stated' && (
                <Button
                  variant="secondary"
                  disabled={busy || mode !== 'view'}
                  onClick={() => void run(() => onChange({ confirm: true }))}
                >
                  {t('settings:memory.confirmNote')}
                </Button>
              )}
            </div>
          </Fact>
          {note.expires && (
            <Fact label={t('settings:memory.keepUntil')}>
              {formatCalendarDate(note.expires, format)}
            </Fact>
          )}
        </MemoryDetails>
      )}
    </article>
  );
}

function ArchivedDetail({
  item,
  onReview,
  onRestore,
  onForget,
  onBack,
  onOpenSource,
}: {
  item: MemoryArchived | ArchivedLearnedSkill;
  onReview?(trigger: HTMLButtonElement): void;
  onRestore(): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const { t } = useTranslation('common');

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
            {onReview ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={(event) => onReview(event.currentTarget)}
              >
                Review copy
              </Button>
            ) : (
              <Button variant="secondary" disabled={busy} onClick={() => void run(onRestore)}>
                {t('settings:memory.bringBack')}
              </Button>
            )}
            <Button
              variant="ghost"
              className="memory-forget"
              disabled={busy}
              onClick={() => setForgetting(true)}
            >
              {t('settings:memory.forget')}
            </Button>
          </div>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {forgetting && (
        <div className="memory-confirm">
          <p>
            {'name' in item
              ? t('settings:memory.forgetArchivedSkill')
              : t('settings:memory.forgetArchivedNote')}
          </p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              {'name' in item ? t('settings:memory.forgetSkill') : t('settings:memory.forgetNote')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setForgetting(false)}>
              {'name' in item ? t('settings:memory.keepSkill') : t('settings:memory.keepNote')}
            </Button>
          </div>
        </div>
      )}
      {'name' in item ? (
        <>
          <p className="memory-meta">
            {t('settings:memory.movedWhen40')} {item.description}
          </p>
          <SkillBody text={item.body} />
        </>
      ) : (
        <MemoryDetails
          dateLabel={t('settings:memory.archived')}
          updated={item.archived}
          sources={item.sources}
          onOpenSource={onOpenSource}
        >
          <Fact label={t('settings:memory.noteField')}>
            <p className="memory-text">{item.text}</p>
          </Fact>
          <Fact label={t('settings:memory.reason')}>{i18n.t(reasons[item.reason])}</Fact>
        </MemoryDetails>
      )}
    </article>
  );
}

function SkillDetail({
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
  const { t } = useTranslation('common');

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
            ? [
                {
                  label: t('settings:memory.skillDescription'),
                  before: skill.description,
                  after: description.trim(),
                },
              ]
            : []),
          ...(body.trim() !== skill.body
            ? [{ label: t('settings:memory.skillSteps'), before: skill.body, after: body.trim() }]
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
      setError(i18n.t('settings:memory.fillSkill'));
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
        {skill.overlayFor
          ? t('settings:memory.overlayFor', { name: skill.overlayFor })
          : t('settings:memory.skill')}
        {skill.version ? ` · v${skill.version}` : ''}
        {skill.stale ? ` · ${t('settings:memory.needsReview')}` : ''}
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
          <Field label={t('settings:memory.whenToUse')}>
            <Input
              value={description}
              maxLength={skillDescriptionChars}
              required
              autoFocus
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field label={t('settings:memory.steps')}>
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
              {t('common:save')}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={discard}>
              {t('common:cancel')}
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
          <p>{t('settings:memory.forgetSkillConfirm')}</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              {t('settings:memory.forgetSkill')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={discard}>
              {t('settings:memory.keepSkill')}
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
              {t('settings:memory.editSkill')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setMode('forget')}>
              {t('settings:memory.forgetSkill')}
            </Button>
            {skill.history && skill.history.length > 0 && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void run(() => onRestore(skill.history!.at(-1)!.version))}
              >
                <ArrowUUpLeftIcon aria-hidden="true" />
                {t('settings:memory.restoreVersion', { version: skill.history.at(-1)!.version })}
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

function AddedSkillDetail({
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
  const { t } = useTranslation('common');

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
        {t('settings:memory.addedSkill')}
      </p>
      {!update && (
        <>
          <SkillHeader name={skill.name} description={skill.description} source={skill.source} />
        </>
      )}
      {!skill.inUse && <Notice>{t('settings:memory.skillChangedOutside')}</Notice>}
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
                  throw new Error(i18n.t('settings:memory.skillChangedConflict'));
                }
              })
            }
          >
            {t('settings:memory.updateSkill')}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setUpdate(null);
              setError('');
            }}
          >
            {t('common:cancel')}
          </Button>
        </div>
      ) : forgetting ? (
        <div className="memory-confirm">
          <p>{t('settings:memory.forgetSkillConfirm')}</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={busy} onClick={() => void run(onForget)}>
              {t('settings:memory.forgetSkill')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setForgetting(false)}>
              {t('settings:memory.keepSkill')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="memory-actions">
          {!skill.inUse && (
            <Button disabled={busy} onClick={() => void run(onConfirm)}>
              <CheckIcon aria-hidden="true" />
              {t('settings:memory.useThisSkill')}
            </Button>
          )}
          {checkable && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void run(async () => setUpdate(await check()))}
            >
              {t('settings:memory.checkForUpdate')}
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={() => setForgetting(true)}>
            <TrashIcon aria-hidden="true" />
            {t('settings:memory.forgetSkill')}
          </Button>
        </div>
      )}
    </article>
  );
}

function ImportSkill({
  onClose,
  onAdd,
}: {
  onClose(): void;
  onAdd(body: ({ text: string } | { path: string }) & { hash: string }): Promise<void>;
}) {
  const { t } = useTranslation('common');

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
          {preview?.replaces
            ? t('settings:memory.reviewUpdate')
            : preview
              ? t('settings:memory.reviewSkill')
              : t('settings:memory.addASkill')}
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
                {t('common:back')}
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
                      throw new Error(i18n.t('settings:memory.skillChangedConflict'));
                    }
                    onClose();
                  })
                }
              >
                {preview.replaces
                  ? t('settings:memory.updateSkill')
                  : t('settings:memory.addSkill')}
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
              <Field label={t('settings:memory.skillsOnComputer')}>
                {usable.length > 8 && (
                  <SearchField
                    type="search"
                    placeholder={t('settings:memory.search')}
                    aria-label={t('settings:memory.searchSkillsOnComputer')}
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
                          ? t('settings:memory.added')
                          : skill.changed
                            ? t('settings:memory.changedSinceAdded')
                            : skill.replaces
                              ? t('settings:memory.sameNameAdded')
                              : skill.path.split('/').slice(0, 3).join('/')}
                      </span>
                    </Button>
                  ))}
                  {shown.length === 0 && (
                    <p className="memory-meta">{t('settings:memory.noSkillMatches')}</p>
                  )}
                </div>
              </Field>
            )}
            {broken.length > 0 && (
              <details className="memory-local-broken">
                <summary className="memory-meta">
                  {t('settings:memory.filesCannotAdd', { count: broken.length })}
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
            <Field label={t('settings:memory.pasteSkillMd')}>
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
                {t('settings:memory.review')}
              </Button>
            </DialogActions>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddSkill({
  onClose,
  onAdd,
}: {
  onClose(): void;
  onAdd(body: { title: string; description: string; body: string }): Promise<void>;
}) {
  const { t } = useTranslation('common');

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
        <DialogTitle>{t('settings:memory.newSkill')}</DialogTitle>
        <form className="memory-form" onSubmit={submit}>
          <Field label={t('settings:memory.nameField')}>
            <Input
              value={title}
              maxLength={64}
              placeholder={t('settings:memory.nameSample')}
              required
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label={t('settings:memory.whenToUse')}>
            <Input
              value={description}
              maxLength={skillDescriptionChars}
              placeholder={t('settings:memory.whenSample')}
              required
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field label={t('settings:memory.steps')}>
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
              {t('settings:memory.saveSkill')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AddNote({
  onClose,
  onAdd,
  trigger,
  copy,
  notes,
}: {
  onClose(): void;
  trigger: HTMLButtonElement;
  copy?: MemoryArchived;
  notes: MemoryNote[];
  onAdd(body: { area: MemoryArea; text: string; expires?: string }): Promise<void>;
}) {
  const { t } = useTranslation('common');

  const format = useDateFormat();
  const [area, setArea] = useState<MemoryArea>(copy?.area ?? 'about');
  const [text, setText] = useState(copy?.text ?? '');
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
        finalFocus={() => (trigger.isConnected ? trigger : false)}
      >
        <DialogTitle>
          {copy ? 'Review a copy' : t('settings:memory.addANote')}
        </DialogTitle>
        {copy && (
          <DialogDescription>
            Nod can’t verify which note replaced this one. Check for conflicts before adding a new
            note. Your current notes won’t change, and the original stays archived.
          </DialogDescription>
        )}
        <form className="memory-form" onSubmit={submit}>
          {copy && (
            <div className="memory-history">
              <h3 className="memory-meta">Current notes ({formatNumber(notes.length)})</h3>
              {notes.length > 0 && (
                <div className="memory-history memory-current-notes">
                  {notes.map((note) => (
                    <p key={note.path} className="memory-text">
                      {areaLabels[note.area]}: {note.text}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
          <Field label={t('settings:memory.noteField')}>
            <Textarea
              value={text}
              maxLength={noteChars}
              rows={3}
              placeholder={t('settings:memory.noteSample')}
              autoFocus
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <Field label={t('common:chart.category')}>
            <Select
              className="memory-short-input"
              options={memoryAreas.map((value) => ({ value, label: areaLabels[value] }))}
              value={area}
              onValueChange={setArea}
            />
          </Field>
          <Field label={t('settings:memory.keepUntil')} hint={t('settings:memory.keepUntilHint')}>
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
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {t('common:cancel')}
            </Button>
            <Button type="submit" disabled={busy || !text.trim()}>
              {busy ? 'Adding…' : t('settings:memory.addNote')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ImportNotes({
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
  const { t } = useTranslation('common');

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
      setError(i18n.t('settings:memory.copyFailed'));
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
          {!result
            ? t('settings:memory.importMemory')
            : result.added
              ? t('settings:memory.memoryImported')
              : t('settings:memory.nothingNew')}
        </DialogTitle>
        <DialogDescription>
          {result
            ? [
                result.added ? t('settings:memory.importAdded', { count: result.added }) : '',
                result.existing
                  ? t('settings:memory.importExisting', { count: result.existing })
                  : '',
                result.skipped ? t('settings:memory.importSkipped', { count: result.skipped }) : '',
              ]
                .filter(Boolean)
                .join(' ')
            : reviewing
              ? t('settings:memory.removeUnwanted')
              : t('settings:memory.copyPromptHint')}
        </DialogDescription>
        {!result && !reviewing && onSkills && (
          <p className="memory-meta">
            {t('settings:memory.addingSkillQuestion')}{' '}
            <button type="button" className="text-link" onClick={onSkills}>
              {t('settings:memory.importASkill')}
            </button>
          </p>
        )}
        {result ? (
          <DialogActions>
            <Button autoFocus onClick={onFinish}>
              {t('settings:memory.continueUsing')}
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
                                aria-label={
                                  gone
                                    ? t('settings:memory.keepItemAria', { text: note.text })
                                    : t('common:remove')
                                }
                                title={gone ? t('settings:memory.keepItem') : t('common:remove')}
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
                  <pre
                    ref={prompt}
                    tabIndex={0}
                    role="region"
                    aria-label={t('settings:memory.promptAria')}
                  >
                    {memoryImportPrompt}
                  </pre>
                  <Button
                    ref={copyButton}
                    type="button"
                    variant="secondary"
                    onClick={() => void copy()}
                  >
                    {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                    {copied ? 'Copied' : t('settings:memory.copyPrompt')}
                  </Button>
                </div>
                <textarea
                  ref={answer}
                  className="input"
                  value={text}
                  rows={4}
                  placeholder={t('settings:memory.answerPlaceholder')}
                  aria-label={t('settings:memory.answerAria')}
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
                    {t('common:back')}
                  </Button>
                )}
                <Button type="submit" disabled={busy || !kept.length}>
                  {!kept.length
                    ? reviewing
                      ? t('settings:memory.importWord')
                      : t('settings:memory.reviewNotesWord')
                    : reviewing
                      ? t('settings:memory.importCount', { count: kept.length })
                      : t('settings:memory.reviewCount', { count: kept.length })}
                </Button>
              </DialogActions>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReviewCard({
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
  const { t } = useTranslation('common');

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
          {t('settings:memory.reviewTitle')}
          <span>
            {' '}
            ·{' '}
            {queued === 1
              ? t('settings:memory.reviewQueueOne')
              : t('settings:memory.reviewQueueOther', { count: queued })}
          </span>
        </h3>
        <Button variant="ghost" disabled={locked} onClick={onLater}>
          {t('settings:memory.later')}
        </Button>
      </div>
      <p className="memory-review-text">{note.text}</p>
      <p className="memory-review-hint">
        {t('settings:memory.reviewHint', { date: formatDayLabel(heard, format) })}
      </p>
      {error && <Notice>{error}</Notice>}
      {forgetting ? (
        <div className="memory-confirm">
          <p>{t('settings:memory.reviewForgetConfirm')}</p>
          <div className="memory-actions">
            <Button variant="destructive" disabled={locked} onClick={() => void run(onForget)}>
              {t('settings:memory.forget')}
            </Button>
            <Button variant="ghost" disabled={locked} onClick={() => setForgetting(false)}>
              {t('common:cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="memory-actions">
          <Button disabled={locked} onClick={() => void run(onKeep)}>
            {t('settings:memory.yesKeep')}
          </Button>
          <Button variant="ghost" disabled={locked} onClick={onEdit}>
            {t('common:edit')}
          </Button>
          <Button
            variant="ghost"
            className="memory-forget"
            disabled={locked}
            onClick={() => setForgetting(true)}
          >
            {t('settings:memory.forget')}
          </Button>
        </div>
      )}
    </section>
  );
}

export function Memory({
  section = 'notes',
  onDone,
  onOpenSource,
  onOpenSkills,
  importRequest = 0,
  initialView,
  headingId,
}: {
  section?: Section;
  onDone(): void;
  onOpenSource?(messageId: string, view: MemoryNavigationState, botId?: string): void;
  onOpenSkills?(): void;
  importRequest?: number;
  initialView?: MemoryNavigationState;
  headingId?: string;
}) {
  const { t } = useTranslation('common');

  const skillsSection = section === 'skills';
  const defaultStage: Stage | null = skillsSection ? 'skills' : null;
  const { data: view, error: loadError, loading, update } = usePageData<MemoryView>('/api/memory');
  const format = useDateFormat();
  const [panel, panelRef] = useState<HTMLDivElement | null>(null);
  const [restoredView] = useState(initialView);
  const [browsing, setBrowsing] = useState(Boolean(initialView));
  const [later, setLater] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage | null>(initialView?.stage ?? defaultStage);
  const [query, setQuery] = useState(initialView?.query ?? '');
  const [chosen, setChosen] = useState<Selection | undefined>(initialView?.selection);
  const [adding, setAdding] = useState<{
    trigger: HTMLButtonElement;
    copy?: MemoryArchived;
  } | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const importButton = useRef<HTMLButtonElement>(null);
  const [settingError, setSettingError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(0);
  const scrolled = useRef(0);
  const scrollPositions = useRef(new Map<string, number>());
  useEffect(() => {
    const scroller = scrollParent(panel);
    if (!scroller) return;
    const onScroll = () => {
      scrolled.current = scroller.scrollTop;
    };
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [panel]);
  const requests = useRef(new Set<AbortController>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const request of requests.current) request.abort();
      requests.current.clear();
    };
  }, []);
  useEffect(() => {
    if (importRequest) setImporting(true);
  }, [importRequest]);
  useSettingsDraft(`${skillsSection ? 'skills' : 'memory'}-operations`, {
    changes: [],
    busy: saving > 0 || exporting,
    save: async () => false,
    discard: () => {},
  });
  const locked = dirty || saving > 0;
  function openSource(messageId: string, botId?: string) {
    onOpenSource?.(
      messageId,
      {
        stage,
        query,
        selection: selectionRef.current ?? null,
      },
      botId,
    );
  }

  async function send(path: string, method: string, body?: object) {
    const request = new AbortController();
    requests.current.add(request);
    setSaving((count) => count + 1);
    try {
      const next = await api<MemoryUpdate>(path, {
        method,
        signal: request.signal,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!mounted.current || request.signal.aborted)
        throw new DOMException(i18n.t('settings:memory.requestCancelled'), 'AbortError');
      update(() => next);
      return next;
    } finally {
      requests.current.delete(request);
      if (mounted.current) setSaving((count) => count - 1);
    }
  }
  async function setting(body: { saving?: boolean; sensitive?: boolean }) {
    setSettingError('');
    await send('/api/memory', 'PATCH', body).catch((cause) => setSettingError(errorMessage(cause)));
  }
  function filter(next: Stage | null) {
    setStage(next ?? defaultStage);
    setChosen(undefined);
  }

  const counts = {
    tentative: 0,
    observed: 0,
    stated: 0,
    archive: (skillsSection ? view?.skillArchive.length : view?.archive.length) ?? 0,
    skills: (view?.skills.length ?? 0) + (view?.addedSkills.length ?? 0),
  } satisfies Record<Stage, number>;
  for (const note of view?.notes ?? []) counts[note.status]++;
  const search = query.trim().toLocaleLowerCase();
  const matches = (text: string) => !search || text.toLocaleLowerCase().includes(search);
  const notes = (view?.notes ?? []).filter(
    (note) => (!stage || stage === note.status) && matches(note.text),
  );
  const archive =
    stage === 'archive' && !skillsSection
      ? (view?.archive ?? []).filter((item) => matches(item.text))
      : [];
  const skillArchive =
    stage === 'archive' && skillsSection
      ? (view?.skillArchive ?? []).filter((item) =>
          matches(`${item.name} ${item.description} ${item.body}`),
        )
      : [];
  const skills =
    stage === 'skills'
      ? (view?.skills ?? []).filter((item) =>
          matches(`${item.name} ${item.description} ${item.body}`),
        )
      : [];
  const added =
    stage === 'skills'
      ? (view?.addedSkills ?? []).filter((item) =>
          matches(`${item.name} ${item.description} ${item.body}`),
        )
      : [];
  const items: NonNullable<Selection>[] =
    stage === 'archive'
      ? [
          ...archive.map((item) => ({ archived: archivedKey(item) })),
          ...skillArchive.map((item) => ({ archivedSkill: archivedSkillKey(item) })),
        ]
      : stage === 'skills'
        ? [
            ...skills.map((item) => ({ skill: item.name })),
            ...added.map((item) => ({ addedSkill: item.name })),
          ]
        : memoryAreas.flatMap((area) =>
            notes.filter((note) => note.area === area).map((note) => ({ note: note.path })),
          );
  const visible = items.map((item) => JSON.stringify(item));
  const listed = (value: NonNullable<Selection>) => visible.includes(JSON.stringify(value));
  if (view && chosen && !locked && !listed(chosen)) setChosen(undefined);
  const selection = chosen === undefined || (!locked && chosen && !listed(chosen)) ? null : chosen;
  const note =
    selection && 'note' in selection
      ? view?.notes.find((n) => n.path === selection.note)
      : undefined;
  const archived =
    selection && 'archived' in selection
      ? view?.archive.find((item) => archivedKey(item) === selection.archived)
      : undefined;
  const skill =
    selection && 'skill' in selection
      ? view?.skills.find((item) => item.name === selection.skill)
      : undefined;
  const archivedSkill =
    selection && 'archivedSkill' in selection
      ? view?.skillArchive.find((item) => archivedSkillKey(item) === selection.archivedSkill)
      : undefined;
  const addedSkill =
    selection && 'addedSkill' in selection
      ? view?.addedSkills.find((item) => item.name === selection.addedSkill)
      : selection && 'skill' in selection && !skill
        ? view?.addedSkills.find((item) => item.name === selection.skill)
        : undefined;
  const onlyActiveSkills = skillsSection && stage === 'skills' && counts.archive === 0;
  const pageMode = Boolean(note || archived || skill || archivedSkill || addedSkill);
  if (!pageMode && editing) setEditing(null);
  const back = () => setChosen(null);
  const unsure = (view?.notes ?? []).filter((item) => item.status === 'tentative');
  const queue = unsure.filter((item) => !later.includes(item.path));
  const opened = pageMode ? JSON.stringify(selection) : '';
  const openedRow = useRef<{ key: string; index: number } | null>(null);
  const screen = `${browsing}:${stage}:${pageMode}`;
  const depth = pageMode ? 3 : !browsing ? 0 : stage === 'archive' ? 2 : 1;
  const shownScreen = useRef({ screen, depth });
  useLayoutEffect(() => {
    const shown = shownScreen.current;
    if (shown.screen === screen) return;
    shownScreen.current = { screen, depth };
    scrollPositions.current.set(shown.screen, scrolled.current);
    const scroller = scrollParent(panel);
    if (scroller && panel?.getClientRects().length) {
      scroller.scrollTop = depth < shown.depth ? (scrollPositions.current.get(screen) ?? 0) : 0;
      scrolled.current = scroller.scrollTop;
    }
    if (headingId && !pageMode && !openedRow.current)
      document.getElementById(headingId)?.focus({ preventScroll: true });
  }, [screen, depth, headingId, panel]);
  useEffect(() => {
    if (!panel || !opened) return;
    openedRow.current = editing ? null : { key: opened, index: visible.indexOf(opened) };
    const frame = requestAnimationFrame(() => {
      (
        panel.querySelector<HTMLElement>('.memory-detail textarea') ??
        panel.querySelector<HTMLElement>(
          '.memory-detail .memory-item-title, .memory-detail .memory-text',
        ) ??
        panel.querySelector<HTMLElement>('.memory-detail .memory-back')
      )?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [opened, panel]);
  useEffect(() => {
    if (!panel || opened || locked || !openedRow.current) return;
    const { key, index } = openedRow.current;
    const frame = requestAnimationFrame(() => {
      openedRow.current = null;
      const rows = panel.querySelectorAll<HTMLElement>('.memory-row');
      const view = scrollParent(panel)?.getBoundingClientRect();
      const row = rows[visible.indexOf(key)];
      const place = row?.getBoundingClientRect();
      const target =
        (place && view && place.bottom > view.top && place.top < view.bottom
          ? row
          : rows[Math.min(index, rows.length - 1)]) ??
        panel.querySelector<HTMLElement>('.memory-search input');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [opened, locked, panel]);
  useHistoryEntry<MemoryNavigationState>(pageMode ? { stage, query, selection } : null, (shown) => {
    if (!shown) {
      if (!locked) return back();
      window.history.forward();
      confirmNavigation(back);
    } else if (!locked) {
      setBrowsing(true);
      setStage(shown.stage);
      setQuery(shown.query);
      setChosen(shown.selection);
    }
  });
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const detailDirty = useCallback((next: boolean) => {
    if (next && selectionRef.current) setChosen(selectionRef.current);
    setDirty(next);
  }, []);

  const row = (item: MemoryNote) => (
    <button
      key={item.path}
      type="button"
      className="memory-row is-plain"
      disabled={locked}
      onClick={() => setChosen({ note: item.path })}
    >
      <span className="memory-row-text">{item.text}</span>
      <span className="memory-row-meta">
        {item.status === 'tentative' ? (
          <span className="memory-unsure">{i18n.t(stageLabel.tentative)}</span>
        ) : item.expires ? (
          t('settings:memory.untilDate', { date: formatCalendarDate(item.expires, format) })
        ) : (
          formatCalendarDate(item.updated, format)
        )}
      </span>
      <CaretRightIcon aria-hidden="true" className="memory-row-chevron" />
    </button>
  );

  const list =
    stage === 'skills' ? (
      skills.length || added.length ? (
        [
          ...skills.map((item) => (
            <button
              key={item.name}
              type="button"
              className="memory-row"
              disabled={locked}
              onClick={() => setChosen({ skill: item.name })}
            >
              <MemoryMark stage="skills" />
              <span className="memory-row-text">{skillTitle(item.name)}</span>
              <span className="memory-row-meta">{formatDayLabel(item.updated, format)}</span>
            </button>
          )),
          ...added.map((item) => (
            <button
              key={`added:${item.name}`}
              type="button"
              className="memory-row"
              disabled={locked}
              onClick={() => setChosen({ addedSkill: item.name })}
            >
              <MemoryMark stage="skills" />
              <span className="memory-row-text">{skillTitle(item.name)}</span>
              <span className="memory-row-meta">
                {item.inUse ? 'Added' : t('settings:memory.needsYourOk')}
              </span>
            </button>
          )),
        ]
      ) : (
        <p className="memory-empty">
          {search ? t('settings:memory.nothingHere') : t('settings:memory.skillsEmptyYet')}
        </p>
      )
    ) : stage === 'archive' ? (
      archive.length || skillArchive.length ? (
        [
          ...archive.map((item) => (
            <button
              key={archivedKey(item)}
              type="button"
              className="memory-row is-plain"
              disabled={locked}
              onClick={() => setChosen({ archived: archivedKey(item) })}
            >
              <span className="memory-row-text is-muted">{item.text}</span>
              <span className="memory-row-meta">{i18n.t(reasons[item.reason])}</span>
              <CaretRightIcon aria-hidden="true" className="memory-row-chevron" />
            </button>
          )),
          ...skillArchive.map((item) => (
            <button
              key={archivedSkillKey(item)}
              type="button"
              className="memory-row"
              disabled={locked}
              onClick={() => setChosen({ archivedSkill: archivedSkillKey(item) })}
            >
              <MemoryMark stage="archive" />
              <span className="memory-row-text is-muted">{skillTitle(item.name)}</span>
              <span className="memory-row-meta">{t('settings:memory.skill')}</span>
            </button>
          )),
        ]
      ) : (
        <p className="memory-empty">
          {search ? t('settings:memory.nothingHere') : t('settings:memory.emptyArchived')}
        </p>
      )
    ) : notes.length ? (
      memoryAreas.map((area) => {
        const group = notes.filter((n) => n.area === area);
        return group.length ? (
          <div key={area} className="memory-group">
            <h4>{areaLabels[area]}</h4>
            {group.map(row)}
          </div>
        ) : null;
      })
    ) : (
      <p className="memory-empty">
        {search ? t('settings:memory.nothingHere') : t('settings:memory.emptyNotes')}
      </p>
    );

  const detail = note ? (
    <NoteDetail
      key={note.path}
      note={note}
      onOpenSource={openSource}
      startEditing={editing === note.path}
      onDirtyChange={detailDirty}
      history={(view?.archive ?? []).filter(
        (item) => item.path === note.path || item.by === note.path,
      )}
      onBack={back}
      onChange={async (body) => {
        await send(`/api/memory/notes/${note.path}`, 'PATCH', body);
      }}
      onArchive={async () => {
        await send(`/api/memory/notes/${note.path}/archive`, 'POST');
        setChosen(undefined);
      }}
      onForget={async () => {
        await send(`/api/memory/notes/${note.path}`, 'DELETE');
        setChosen(undefined);
      }}
    />
  ) : archived ? (
    <ArchivedDetail
      key={archivedKey(archived)}
      item={archived}
      onReview={
        archived.recovery === 'copy'
          ? (trigger) => setAdding({ trigger, copy: archived })
          : undefined
      }
      onOpenSource={openSource}
      onBack={back}
      onRestore={async () => {
        const next = await send('/api/memory/archive/restore', 'POST', {
          path: archived.path,
          archived: archived.archived,
        });
        setStage(null);
        setChosen(next.path ? { note: next.path } : undefined);
      }}
      onForget={async () => {
        await send('/api/memory/archive/forget', 'POST', {
          path: archived.path,
          archived: archived.archived,
        });
        setChosen(undefined);
      }}
    />
  ) : skill ? (
    <SkillDetail
      key={skill.name}
      skill={skill}
      onOpenSource={openSource}
      onDirtyChange={detailDirty}
      onBack={back}
      onChange={async (body) => {
        await send(`/api/memory/skills/${skill.name}`, 'PATCH', body);
      }}
      onRestore={async (version) => {
        await send(`/api/memory/skills/${skill.name}/restore`, 'POST', { version });
      }}
      onForget={async () => {
        await send(`/api/memory/skills/${skill.name}`, 'DELETE');
        setChosen(undefined);
      }}
    />
  ) : addedSkill ? (
    <AddedSkillDetail
      key={addedSkill.name}
      skill={addedSkill}
      onBack={back}
      onConfirm={async () => {
        await send(`/api/memory/added-skills/${addedSkill.name}/confirm`, 'POST', {
          hash: addedSkill.hash,
        });
      }}
      onForget={async () => {
        await send(`/api/memory/added-skills/${addedSkill.name}`, 'DELETE');
        setChosen(undefined);
      }}
      onUpdate={async (hash) => {
        await send('/api/memory/added-skills', 'POST', { name: addedSkill.name, hash });
      }}
    />
  ) : archivedSkill ? (
    <ArchivedDetail
      key={archivedSkillKey(archivedSkill)}
      item={archivedSkill}
      onOpenSource={openSource}
      onBack={back}
      onRestore={async () => {
        const next = await send('/api/memory/skill-archive/restore', 'POST', {
          name: archivedSkill.name,
          archived: archivedSkill.archived,
        });
        setStage('skills');
        setChosen(next.path ? { skill: next.path } : undefined);
      }}
      onForget={async () => {
        await send('/api/memory/skill-archive/forget', 'POST', {
          name: archivedSkill.name,
          archived: archivedSkill.archived,
        });
        setChosen(undefined);
      }}
    />
  ) : null;

  const exportMemory = () => {
    setExporting(true);
    setSettingError('');
    downloadExport('/api/memory/export', 'nod-memory.md')
      .catch((cause) => setSettingError(errorMessage(cause)))
      .finally(() => setExporting(false));
  };
  const listRegion = <div className="memory-list">{list}</div>;
  const searchField = (
    <SearchField
      className="memory-search"
      type="search"
      value={query}
      placeholder={t('settings:memory.search')}
      aria-label={
        skillsSection ? t('settings:memory.searchSkills') : t('settings:memory.searchMemory')
      }
      disabled={locked}
      onChange={(event) => setQuery(event.target.value)}
      onClear={() => setQuery('')}
    />
  );
  const inArchive = stage === 'archive';
  const listTitle = inArchive ? t('settings:memory.archived') : t('settings:memory.memoryTitle');
  const reviewNote = queue[0];
  const notesScreen = !browsing ? (
    <>
      <h2 id={headingId} tabIndex={-1} className="settings-page-title">
        {t('settings:sections.memory')}
      </h2>
      {settingError && <Notice>{settingError}</Notice>}
      {view && (
        <>
          <section className="account-region">
            <SettingRow
              label={t('settings:memory.saveMemories')}
              description={t('settings:memory.saveMemoriesDescription')}
            >
              <Switch
                checked={view.saving}
                readOnly={saving > 0}
                aria-label={t('settings:memory.saveMemories')}
                onCheckedChange={(saving) => void setting({ saving })}
              />
            </SettingRow>
            <SettingRow
              label={t('settings:memory.includeSensitiveTopics')}
              description={t('settings:memory.includeSensitiveTopicsDescription')}
            >
              <Switch
                checked={view.sensitive}
                readOnly={saving > 0}
                aria-label={t('settings:memory.includeSensitiveTopics')}
                onCheckedChange={(sensitive) => void setting({ sensitive })}
              />
            </SettingRow>
          </section>
          <section className="account-region">
            <SettingRow
              label={t('settings:memory.memoryTitle')}
              description={
                <>
                  {t('settings:memory.memoryDescription')}
                  {unsure.length > 0 && (
                    <span className="memory-unsure memory-unsure-count">
                      {t('settings:memory.unsureCount', { count: formatNumber(unsure.length) })}
                    </span>
                  )}
                </>
              }
            >
              <Button
                variant="secondary"
                disabled={locked}
                onClick={() => {
                  setBrowsing(true);
                  setStage(null);
                  setQuery('');
                  setChosen(undefined);
                  setLater([]);
                }}
              >
                {t('settings:memory.open')}
              </Button>
            </SettingRow>
            <SettingRow
              label={t('settings:memory.importFromAnotherAssistant')}
              description={t('settings:memory.importFromAnotherAssistantDescription')}
            >
              <Button
                ref={importButton}
                variant="secondary"
                disabled={locked}
                onClick={() => setImporting(true)}
              >
                {t('settings:memory.importWord')}
              </Button>
            </SettingRow>
            <SettingRow
              label={t('settings:memory.exportMemory')}
              description={t('settings:memory.exportMemoryDescription')}
            >
              <Button variant="secondary" disabled={locked || exporting} onClick={exportMemory}>
                {t('settings:memory.download')}
              </Button>
            </SettingRow>
          </section>
        </>
      )}
    </>
  ) : pageMode ? (
    <>
      <h2 id={headingId} tabIndex={-1} className="sr-only">
        {listTitle}
      </h2>
      {detail}
    </>
  ) : (
    <>
      <Button
        variant="ghost"
        className="memory-back"
        disabled={locked}
        onClick={() => {
          if (inArchive) filter(null);
          else {
            setBrowsing(false);
            setQuery('');
          }
        }}
      >
        <CaretLeftIcon aria-hidden="true" />
        {inArchive ? t('settings:memory.memoryTitle') : 'Memory'}
      </Button>
      <div className="memory-title">
        <h2 id={headingId} tabIndex={-1} className="settings-page-title">
          {listTitle}
        </h2>
        <div className="memory-title-actions">
          {searchField}
          {!inArchive && (
            <Button
              variant="secondary"
              disabled={locked}
              onClick={(event) => setAdding({ trigger: event.currentTarget })}
            >
              {t('settings:memory.add')}
            </Button>
          )}
        </div>
      </div>
      {settingError && <Notice>{settingError}</Notice>}
      {inArchive ? (
        <p className="memory-intro">
          Nod doesn’t use archived notes. Open a note to bring it back or review a copy. When memory
          is full, the oldest drop off first.
        </p>
      ) : (
        <>
          {reviewNote && !search && (
            <ReviewCard
              key={reviewNote.path}
              note={reviewNote}
              queued={queue.length}
              disabled={locked}
              onKeep={async () => {
                await send(`/api/memory/notes/${reviewNote.path}`, 'PATCH', { confirm: true });
              }}
              onEdit={() => {
                setEditing(reviewNote.path);
                setChosen({ note: reviewNote.path });
              }}
              onForget={async () => {
                await send(`/api/memory/notes/${reviewNote.path}`, 'DELETE');
              }}
              onLater={() => setLater((paths) => [...paths, reviewNote.path])}
            />
          )}
        </>
      )}
      {listRegion}
      {!inArchive && counts.archive > 0 && (
        <button
          type="button"
          className="memory-archive-link"
          disabled={locked}
          onClick={() => filter('archive')}
        >
          <span>{t('settings:memory.archived')}</span>
          <span className="memory-row-meta">{formatNumber(counts.archive)}</span>
          <CaretRightIcon aria-hidden="true" className="memory-row-chevron" />
        </button>
      )}
    </>
  );

  return (
    <BackLabel.Provider value={skillsSection ? t('settings:sections.skills') : listTitle}>
      <div className="memory-panel" ref={panelRef} data-analytics-private>
        {!view && !skillsSection && (
          <h2 id={headingId} tabIndex={-1} className="settings-page-title">
            {t('settings:sections.memory')}
          </h2>
        )}
        {loadError && (
          <Notice>
            {t(
              skillsSection ? 'settings:memory.loadErrorSkills' : 'settings:memory.loadErrorMemory',
            )}{' '}
            {loadError}
          </Notice>
        )}
        {loading && (
          <Loading
            label={
              skillsSection
                ? t('settings:memory.loadingSkills')
                : t('settings:memory.loadingMemory')
            }
          />
        )}
        {!view ? null : !skillsSection ? (
          notesScreen
        ) : pageMode ? (
          detail
        ) : (
          <>
            {settingError && <Notice>{settingError}</Notice>}
            <div className="memory-bar">
              {searchField}
              <Button
                ref={importButton}
                variant="ghost"
                aria-label={t('settings:memory.importWord')}
                title={t('settings:memory.importWord')}
                disabled={locked}
                onClick={() => setImporting(true)}
              >
                <TrayArrowDownIcon aria-hidden="true" />
                <span className="memory-bar-label">{t('settings:memory.importWord')}</span>
              </Button>
              <Button disabled={locked} onClick={() => setCreating(true)}>
                <PlusIcon aria-hidden="true" />
                {t('settings:memory.newSkill')}
              </Button>
            </div>
            {!onlyActiveSkills && (
              <Stages counts={counts} selected={stage} onSelect={filter} disabled={locked} />
            )}
            {stage && !onlyActiveSkills && (
              <p className="memory-hint">
                {i18n.t(
                  skillStages.find((item) => item.id === stage)?.hint ??
                    'settings:memory.hintActive',
                )}
              </p>
            )}
            {listRegion}
          </>
        )}
        {adding && (
          <AddNote
            trigger={adding.trigger}
            copy={adding.copy}
            notes={view?.notes ?? []}
            onClose={() => setAdding(null)}
            onAdd={async (body) => {
              const next = await send('/api/memory/notes', 'POST', body);
              setStage(null);
              setQuery('');
              setChosen(next.path ? { note: next.path } : undefined);
            }}
          />
        )}
        {creating && (
          <AddSkill
            onClose={() => setCreating(false)}
            onAdd={async (body) => {
              const next = await send('/api/memory/skills', 'POST', body);
              setQuery('');
              setChosen(next.path ? { skill: next.path } : undefined);
            }}
          />
        )}
        {importing && skillsSection && (
          <ImportSkill
            onClose={() => {
              setImporting(false);
              requestAnimationFrame(() => importButton.current?.focus());
            }}
            onAdd={async (body) => {
              const next = await send('/api/memory/added-skills', 'POST', body);
              setQuery('');
              setChosen(next.path ? { addedSkill: next.path } : undefined);
            }}
          />
        )}
        {importing && !skillsSection && (
          <ImportNotes
            onClose={() => {
              setImporting(false);
              requestAnimationFrame(() => importButton.current?.focus());
            }}
            onFinish={() => {
              setImporting(false);
              onDone();
            }}
            onSkills={
              onOpenSkills &&
              (() => {
                setImporting(false);
                onOpenSkills();
              })
            }
            onImport={async (notes) => {
              const next = await send('/api/memory/import', 'POST', { notes });
              setStage(null);
              setQuery('');
              setChosen(undefined);
              return next.imported;
            }}
          />
        )}
      </div>
    </BackLabel.Provider>
  );
}
