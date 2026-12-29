import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CaretLeftIcon, CaretRightIcon, TrayArrowDownIcon, PlusIcon } from '../ui/icons';
import {
  areaLabels,
  memoryAreas,
  type ArchivedLearnedSkill,
  type MemoryNote,
  type MemoryUpdate,
  type MemoryView,
  skillTitle,
} from '../../shared/memory';
import { Switch } from '../ui/switch';
import { Button } from '../ui/button';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import { Toggle, ToggleGroup } from '../ui/toggle';
import { SettingRow } from '../ui/setting-row';
import { useHistoryEntry } from '../hooks/use-history-entry';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { downloadExport } from '../lib/download';
import { Tooltip } from '../ui/tooltip';
import { useSettingsDraft } from '../components/settings-drafts';
import {
  formatCalendarDate,
  formatDayLabel,
  formatNumber,
  useDateFormat,
} from '../lib/date-format';
import { confirmNavigation } from '../lib/navigation';
import {
  BackLabel,
  MemoryMark,
  archivedKey,
  reasons,
  stageLabel,
  type Stage,
} from '../components/memory-parts';
import { OnDemand } from '../components/on-demand';
import './memory.css';

const loadDetails = () => import('../components/memory-details');
const loadForms = () => import('../components/memory-forms');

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

const skillStages: Array<{ id: Stage; label: string; hint: string }> = [
  {
    id: 'skills',
    label: 'Active',
    hint: 'How to do a task, written by Nod from what it did and read, by you, or added from another agent. Nod follows them next time.',
  },
  {
    id: 'archive',
    label: 'Disabled',
    hint: 'Skills Nod wrote that moved out when 40 were full. You can bring them back.',
  },
];
const archivedSkillKey = (item: ArchivedLearnedSkill) => `${item.name}@${item.archived}`;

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
  return (
    <ToggleGroup
      className="memory-stages"
      aria-label="Filter by status"
      value={[selected ?? 'skills']}
      disabled={disabled}
      onValueChange={([value]) => onSelect(value ?? null)}
    >
      {skillStages.map((stage) => (
        <Tooltip key={stage.id} content={stage.hint}>
          <Toggle value={stage.id} className="memory-stage">
            <MemoryMark stage={stage.id} />
            {stage.label}
            <span className="memory-stage-count">{counts[stage.id]}</span>
          </Toggle>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}

function scrollParent(element: HTMLElement | null) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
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
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const importButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [settingError, setSettingError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [detailReady, setDetailReady] = useState(false);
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
        throw new DOMException('Request cancelled.', 'AbortError');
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
  }, [opened, panel, detailReady]);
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
          <span className="memory-unsure">{stageLabel.tentative}</span>
        ) : item.expires ? (
          `Until ${formatCalendarDate(item.expires, format)}`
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
              <span className="memory-row-meta">{item.inUse ? 'Added' : 'Needs your OK'}</span>
            </button>
          )),
        ]
      ) : (
        <p className="memory-empty">
          {search
            ? 'Nothing here.'
            : 'Nothing yet. Nod writes one after a task worth repeating. Select New skill to write one, or Import to add one from another agent.'}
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
              <span className="memory-row-meta">{reasons[item.reason]}</span>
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
              <span className="memory-row-meta">Skill</span>
            </button>
          )),
        ]
      ) : (
        <p className="memory-empty">{search ? 'Nothing here.' : 'Nothing archived.'}</p>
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
        {search ? 'Nothing here.' : 'Nothing yet. Tell Nod something to remember, or add it here.'}
      </p>
    );

  const detail = pageMode ? (
    <OnDemand load={loadDetails} onDismiss={back} onReady={() => setDetailReady(true)}>
      {({ NoteDetail, ArchivedDetail, SkillDetail, AddedSkillDetail }) =>
        note ? (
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
        ) : null
      }
    </OnDemand>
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
      placeholder="Search"
      aria-label={skillsSection ? 'Search skills' : 'Search memory'}
      disabled={locked}
      onChange={(event) => setQuery(event.target.value)}
      onClear={() => setQuery('')}
    />
  );
  const inArchive = stage === 'archive';
  const listTitle = inArchive ? 'Archived' : 'Nod’s memory';
  const reviewNote = queue[0];
  const notesScreen = !browsing ? (
    <>
      <h2 id={headingId} tabIndex={-1} className="settings-page-title">
        Memory
      </h2>
      {settingError && <Notice>{settingError}</Notice>}
      {view && (
        <>
          <section className="account-region">
            <SettingRow
              label="Save memories from chats"
              description="Nod saves facts, preferences and skills from your chats and uses them later."
            >
              <Switch
                checked={view.saving}
                readOnly={saving > 0}
                aria-label="Save memories from chats"
                onCheckedChange={(saving) => void setting({ saving })}
              />
            </SettingRow>
            <SettingRow
              label="Include sensitive topics"
              description="Health, religion, politics and other personal topics. When off, Nod saves these only when you ask."
            >
              <Switch
                checked={view.sensitive}
                readOnly={saving > 0}
                aria-label="Include sensitive topics"
                onCheckedChange={(sensitive) => void setting({ sensitive })}
              />
            </SettingRow>
          </section>
          <section className="account-region">
            <SettingRow
              label="Nod’s memory"
              description={
                <>
                  See, add, change or forget what Nod knows about you.
                  {unsure.length > 0 && (
                    <span className="memory-unsure memory-unsure-count">
                      Nod isn’t sure about {formatNumber(unsure.length)}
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
                Open
              </Button>
            </SettingRow>
            <SettingRow
              label="Bring memory from another assistant"
              description="Nod gives you a prompt for ChatGPT, Claude or Gemini. Paste their answer back into Nod."
            >
              <Button
                ref={importButton}
                variant="secondary"
                disabled={locked}
                onClick={() => setImporting(true)}
              >
                Import
              </Button>
            </SettingRow>
            <SettingRow
              label="Export memory"
              description="Download everything Nod remembers as a text file."
            >
              <Button variant="secondary" disabled={locked || exporting} onClick={exportMemory}>
                Download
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
        {inArchive ? 'Nod’s memory' : 'Memory'}
      </Button>
      <div className="memory-title">
        <h2 id={headingId} tabIndex={-1} className="settings-page-title">
          {listTitle}
        </h2>
        <div className="memory-title-actions">
          {searchField}
          {!inArchive && (
            <Button
              ref={addButton}
              variant="secondary"
              disabled={locked}
              onClick={() => setAdding(true)}
            >
              Add
            </Button>
          )}
        </div>
      </div>
      {settingError && <Notice>{settingError}</Notice>}
      {inArchive ? (
        <p className="memory-intro">
          Replaced, expired or not mentioned for 60 days. Nod doesn’t use these, and you can bring
          them back. When memory is full, the oldest drop off first.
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
          <span>Archived</span>
          <span className="memory-row-meta">{formatNumber(counts.archive)}</span>
          <CaretRightIcon aria-hidden="true" className="memory-row-chevron" />
        </button>
      )}
    </>
  );

  return (
    <BackLabel.Provider value={skillsSection ? 'Skills' : listTitle}>
      <div className="memory-panel" ref={panelRef} data-analytics-private>
        {!view && !skillsSection && (
          <h2 id={headingId} tabIndex={-1} className="settings-page-title">
            Memory
          </h2>
        )}
        {loadError && (
          <Notice>
            Could not load your {skillsSection ? 'skills' : 'memory'}. {loadError}
          </Notice>
        )}
        {loading && <Loading label={skillsSection ? 'Loading skills…' : 'Loading memory…'} />}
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
                aria-label="Import"
                title="Import"
                disabled={locked}
                onClick={() => setImporting(true)}
              >
                <TrayArrowDownIcon aria-hidden="true" />
                <span className="memory-bar-label">Import</span>
              </Button>
              <Button disabled={locked} onClick={() => setCreating(true)}>
                <PlusIcon aria-hidden="true" />
                New skill
              </Button>
            </div>
            {!onlyActiveSkills && (
              <Stages counts={counts} selected={stage} onSelect={filter} disabled={locked} />
            )}
            {stage && !onlyActiveSkills && (
              <p className="memory-hint">{skillStages.find((item) => item.id === stage)?.hint}</p>
            )}
            {listRegion}
          </>
        )}
        {adding && (
          <OnDemand load={loadForms} onDismiss={() => setAdding(false)}>
            {({ AddNote }) => (
              <AddNote
                returnFocus={addButton}
                onClose={() => setAdding(false)}
                onAdd={async (body) => {
                  const next = await send('/api/memory/notes', 'POST', body);
                  setStage(null);
                  setQuery('');
                  setChosen(next.path ? { note: next.path } : undefined);
                }}
              />
            )}
          </OnDemand>
        )}
        {creating && (
          <OnDemand load={loadForms} onDismiss={() => setCreating(false)}>
            {({ AddSkill }) => (
              <AddSkill
                onClose={() => setCreating(false)}
                onAdd={async (body) => {
                  const next = await send('/api/memory/skills', 'POST', body);
                  setQuery('');
                  setChosen(next.path ? { skill: next.path } : undefined);
                }}
              />
            )}
          </OnDemand>
        )}
        {importing && skillsSection && (
          <OnDemand load={loadForms} onDismiss={() => setImporting(false)}>
            {({ ImportSkill }) => (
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
          </OnDemand>
        )}
        {importing && !skillsSection && (
          <OnDemand load={loadForms} onDismiss={() => setImporting(false)}>
            {({ ImportNotes }) => (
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
          </OnDemand>
        )}
      </div>
    </BackLabel.Provider>
  );
}
