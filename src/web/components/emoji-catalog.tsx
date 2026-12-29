import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import data from 'emoji-picker-react/dist/data/emojis-en';
import {
  FlagIcon,
  GameControllerIcon,
  HeartIcon,
  LeafIcon,
  LightbulbIcon,
  AirplaneTiltIcon,
  SmileyIcon,
  ForkKnifeIcon,
} from '../ui/icons';
import { canDraw, emojiText, useEmojiCheck } from '../lib/emoji-support';
import './emoji-catalog.css';

type Emoji = { at: number; name: string; version?: string; forms: string[] };
type Words = Record<string, { n: string[] }[]>;

const size = 36;
const labelHeight = 28;
const popupHeight = 43;
const toneWidth = 28;
const tones = [
  ['NEUTRAL', ''],
  ['LIGHT', '\u{1f3fb}'],
  ['MEDIUM_LIGHT', '\u{1f3fc}'],
  ['MEDIUM', '\u{1f3fd}'],
  ['MEDIUM_DARK', '\u{1f3fe}'],
  ['DARK', '\u{1f3ff}'],
];
const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
const categories = [
  { id: 'smileys_people', label: 'Smileys and people', Icon: SmileyIcon },
  { id: 'animals_nature', label: 'Animals and nature', Icon: LeafIcon },
  { id: 'food_drink', label: 'Food and drink', Icon: ForkKnifeIcon },
  { id: 'travel_places', label: 'Travel and places', Icon: AirplaneTiltIcon },
  { id: 'activities', label: 'Activities', Icon: GameControllerIcon },
  { id: 'objects', label: 'Objects', Icon: LightbulbIcon },
  { id: 'symbols', label: 'Symbols', Icon: HeartIcon },
  { id: 'flags', label: 'Flags', Icon: FlagIcon },
].map((category) => ({
  ...category,
  emoji: data.emojis[category.id]
    .map(({ n, u, v = [], a }, at) => ({
      at,
      name: n.at(-1) ?? '',
      version: a,
      forms: [u, ...v.slice(0, 5)].map(emojiText),
    }))
    .filter(({ forms }) => !['♀️', '♂️', '⚕️'].includes(forms[0])),
}));

let allWords: Words | undefined;

function loadWords() {
  return import('emoji-picker-react/dist/data/emojis-en?words')
    .then((words) => (allWords = words.default.emojis))
    .catch(() => ({}));
}

function distance(from: DOMRect, to: DOMRect) {
  return (
    Math.max(0, to.top - from.bottom, from.top - to.bottom) +
    2 * Math.max(0, to.left - from.right, from.left - to.right) +
    Math.abs(to.left + to.right - from.left - from.right) / 2000
  );
}

function nearest(from: Element, candidates: (Element | null)[]) {
  const box = from.getBoundingClientRect();
  const gap = (element: Element) => distance(box, element.getBoundingClientRect());
  return candidates
    .filter((element) => element !== null)
    .reduce<Element | null>(
      (best, element) => (best && gap(best) <= gap(element) ? best : element),
      null,
    ) as HTMLElement | null;
}

const child = (element: Element | null) =>
  (element?.firstElementChild ?? null) as HTMLElement | null;
const sibling = (element: Element, step: number) =>
  (step > 0 ? element.nextElementSibling : element.previousElementSibling) as HTMLElement | null;

export default function EmojiCatalog({
  onSelect,
  autoFocus = true,
  skinTones = true,
}: {
  onSelect(emoji: string, name: string): void;
  autoFocus?: boolean;
  skinTones?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const toneButtons = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const keyboard = useRef(false);
  const pressed = useRef(false);
  const pickWhenFound = useRef(false);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [words, setWords] = useState(allWords);
  const [missing, setMissing] = useState(0);
  const [tone, setTone] = useState('');
  const [toneOpen, setToneOpen] = useState(false);
  const [popup, setPopup] = useState<{
    emoji: Emoji;
    cell: string;
    left: number;
    top: number;
    up: boolean;
  }>();
  const [scroll, setScroll] = useState(0);
  const [{ width, height }, setBox] = useState({ width: 0, height: 0 });
  const term = words ? query : '';

  const formOf = ({ forms }: Emoji) =>
    (tone && forms.find((form) => form.includes(tone))) || forms[0];
  const found = useMemo(
    () =>
      categories.map(({ id, emoji }) =>
        emoji.filter(
          (item) =>
            canDraw(formOf(item), item.version) &&
            (!term ||
              item.name.toLowerCase().includes(term) ||
              words?.[id]?.[item.at].n.some((word) => word.toLowerCase().includes(term))),
        ),
      ),
    [term, words, tone, missing],
  );
  const columns = Math.max(1, Math.floor(width / size));
  const gap = columns > 1 ? (width - columns * size) / (columns - 1) : 0;
  let bottom = 0;
  const sections = found.map((emoji) => {
    const top = bottom;
    const contentHeight = Math.ceil(emoji.length / columns) * size;
    if (emoji.length) bottom += labelHeight + contentHeight;
    const near = !top || (top <= scroll + height && bottom >= scroll);
    const first = Math.max(0, Math.ceil((scroll - top) / size) - 3) * columns;
    const last = Math.floor((scroll + height + size - top) / size + 1) * columns;
    return {
      emoji,
      top,
      bottom,
      contentHeight,
      first,
      cells: near && width ? emoji.slice(first, last) : [],
    };
  });
  const count = found.reduce((total, { length }) => total + length, 0);
  const end = sections[sections.length - 1];
  const active =
    end.emoji.length && end.top >= scroll && bottom <= scroll + height
      ? sections.length - 1
      : Math.max(
          0,
          sections.findIndex((item) => item.emoji.length && item.bottom > scroll + 1),
        );
  const forms = popup && canDraw(formOf(popup.emoji), popup.emoji.version) ? popup.emoji.forms : [];
  useEmojiCheck([...sections.flatMap(({ cells }) => cells.map(formOf)), ...forms], setMissing);

  useLayoutEffect(() => {
    const measure = () => {
      const next = { width: list.current!.clientWidth, height: body.current!.clientHeight };
      setBox((box) => (box.width === next.width && box.height === next.height ? box : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list.current!);
    observer.observe(body.current!);
    return () => observer.disconnect();
  }, []);

  const cellAt = (at: string) => list.current?.querySelector<HTMLElement>(`[data-cell="${at}"]`);

  function closePopups() {
    if (popup && body.current?.contains(document.activeElement))
      cellAt(popup.cell)?.focus({ preventScroll: true });
    setPopup(undefined);
    setToneOpen(false);
  }

  function search(value: string) {
    setText(value);
    if (composing.current) return;
    const next = value.trim().toLowerCase();
    setQuery(next);
    if (next && !words) void loadWords().then(setWords);
  }

  function clear() {
    search('');
    input.current?.focus();
  }

  function visibleCells(slack = 3.6) {
    const { top, bottom: end } = body.current!.getBoundingClientRect();
    return Array.from(list.current!.querySelectorAll<HTMLElement>('[role="gridcell"]')).filter(
      (cell) => {
        const box = cell.getBoundingClientRect();
        return box.top >= top + labelHeight - slack && box.bottom <= end + 1;
      },
    );
  }

  function enter(cell?: HTMLElement | null) {
    if (!cell) return;
    cell.focus();
    const view = body.current!;
    const covered =
      view.getBoundingClientRect().top + labelHeight - cell.getBoundingClientRect().top;
    if (covered > 0) view.scrollTop -= covered;
  }

  function reach(group: number, index: number) {
    const at = `${group}-${index}`;
    const top = sections[group].top + Math.floor(index / columns) * size;
    const view = body.current!;
    if (!cellAt(at)) {
      view.scrollTop = top;
      flushSync(() => setScroll(view.scrollTop));
    }
    const cell = cellAt(at);
    enter(cell);
    return cell;
  }

  function pickFirst() {
    const group = found.findIndex(({ length }) => length);
    if (!term) {
      const [cell] = visibleCells();
      enter(cell);
      cell?.click();
    } else if (group >= 0) reach(group, 0)?.click();
  }

  const settled = useEffectEvent(() => {
    if (!pickWhenFound.current) return;
    pickWhenFound.current = false;
    if (term) pickFirst();
  });
  useLayoutEffect(() => {
    body.current!.scrollTop = 0;
    setScroll(0);
  }, [term, text]);
  useEffect(() => settled(), [term]);

  const escape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== 'Escape' || !root.current?.contains(event.target as Node)) return;
    if (composing.current || event.isComposing) return;
    keyboard.current = true;
    if (!popup && !toneOpen && !text) return;
    event.preventDefault();
    event.stopPropagation();
    if (popup || toneOpen) return closePopups();
    clear();
  });
  useEffect(() => {
    const onEscape = (event: globalThis.KeyboardEvent) => escape(event);
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, []);

  function openPopup(emoji: Emoji, group: number, index: number) {
    if (!skinTones || emoji.forms.length < 2) return;
    const top = sections[group].top + labelHeight + Math.floor(index / columns) * size;
    const up = scroll > top - popupHeight;
    setToneOpen(false);
    setPopup({
      emoji,
      cell: `${group}-${index}`,
      up,
      top: up ? top + size : top - popupHeight,
      left: Math.round((index % columns) * (size + gap)) + size / 2,
    });
  }

  function press(event: PointerEvent, open: () => void) {
    if (!event.isPrimary) return;
    const { clientX, clientY, pointerType } = event;
    const done = new AbortController();
    const timer = setTimeout(() => {
      pressed.current = true;
      open();
    }, 500);
    const release = () => {
      clearTimeout(timer);
      done.abort();
      requestAnimationFrame(() => {
        pressed.current = false;
      });
    };
    const { signal } = done;
    window.addEventListener('pointerup', release, { signal });
    window.addEventListener('pointercancel', release, { signal });
    body.current!.addEventListener('scroll', () => clearTimeout(timer), { signal });
    window.addEventListener(
      'pointermove',
      (move) => {
        if (
          pointerType !== 'mouse' &&
          Math.hypot(move.clientX - clientX, move.clientY - clientY) > 8
        )
          clearTimeout(timer);
      },
      { signal },
    );
  }

  function pick(form: string, name: string) {
    if (pressed.current) return;
    closePopups();
    onSelect(form, name);
  }

  function hover(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    const cell = (event.target as Element).closest('button');
    const focused = document.activeElement;
    const free =
      focused === document.body || (root.current?.contains(focused) && focused !== input.current);
    const edge = body.current!.getBoundingClientRect().bottom;
    if (cell && free && cell.getBoundingClientRect().bottom <= edge) cell.focus();
  }

  function move(from: HTMLElement, step: number, across: boolean, leave: boolean) {
    if (!from.dataset.cell) return sibling(from, step)?.focus();
    const [group, index] = from.dataset.cell.split('-').map(Number);
    const column = across ? index % columns : 0;
    const next = across ? (Math.floor(index / columns) + step) * columns : index + step;
    let to = group;
    if (next < 0 || next >= found[group].length)
      do to += step;
      while (found[to]?.length === 0);
    const { length } = found[to] ?? [];
    if (length) {
      const last = across ? Math.floor((length - 1) / columns) * columns : length - 1;
      const start = to === group ? next : step > 0 ? 0 : last;
      reach(to, Math.min(start + column, length - 1));
    } else if (across && leave && step < 0) {
      if (term) input.current?.focus();
      else nearest(from, Array.from(tabs.current!.children))?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    const { key } = event;
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    keyboard.current = true;
    if (key !== 'Enter') pickWhenFound.current = false;
    const target = event.target as HTMLElement;
    const step = steps[key];
    const across = key === 'ArrowUp' || key === 'ArrowDown';
    const command = event.metaKey || event.ctrlKey || event.altKey;
    const plain = !command && !event.shiftKey;
    const goDown = () => (term ? enter(visibleCells()[0]) : child(tabs.current)?.focus());

    if (target === input.current) {
      const { selectionStart, selectionEnd, value } = input.current;
      if (key === 'Enter') {
        event.preventDefault();
        if (query === term) pickFirst();
        else pickWhenFound.current = true;
      } else if (key === 'ArrowDown' && plain) {
        event.preventDefault();
        goDown();
      } else if (
        key === 'ArrowRight' &&
        plain &&
        skinTones &&
        selectionStart === value.length &&
        selectionEnd === value.length
      ) {
        event.preventDefault();
        flushSync(() => setToneOpen(true));
        child(toneButtons.current)?.focus();
      }
      return;
    }

    const area = [toneButtons, tabs, body].find((item) => item.current?.contains(target));
    if (!area) return;
    if (step && (plain || area !== toneButtons)) event.preventDefault();
    else {
      const cell = target.closest<HTMLElement>('[role="gridcell"]');
      if (key === ' ' && area === body) {
        event.preventDefault();
        const [group, index] = cell?.dataset.cell?.split('-').map(Number) ?? [];
        if (cell) openPopup(found[group][index], group, index);
      } else if (!command && /^[\p{L}\p{N}]$/u.test(key)) {
        event.preventDefault();
        closePopups();
        input.current?.focus();
        search(text + key);
      }
      return;
    }

    if (area === toneButtons) {
      if (key === 'ArrowDown') {
        goDown();
        setToneOpen(false);
      } else if (!across)
        ((toneOpen && sibling(target, -step)) || (step < 0 ? input.current : null))?.focus();
    } else if (area === tabs) {
      if (!across) sibling(target, step)?.focus();
      else if (plain && step < 0)
        nearest(target, [input.current, child(toneButtons.current)])?.focus();
      else if (plain) enter(nearest(target, visibleCells(1)));
    } else if (across && (popup || toneOpen)) closePopups();
    else move(target, step, across, plain);
  }

  return (
    <aside
      ref={root}
      className="emoji-catalog"
      onKeyDown={onKeyDown}
      onBlur={() => {
        pickWhenFound.current = false;
      }}
    >
      <div className="emoji-search">
        <div className="emoji-field">
          <input
            ref={input}
            type="text"
            autoFocus={autoFocus}
            placeholder="Search emoji"
            aria-label="Type to search for an emoji"
            value={text}
            onChange={(event) => search(event.target.value)}
            onFocus={closePopups}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              search(event.currentTarget.value);
            }}
          />
          {term && (
            <span className="emoji-status" role="status" aria-live="polite" aria-atomic="true">
              {count
                ? `${count} ${count === 1 ? 'result' : 'results'} found. Use up and down arrow keys to navigate.`
                : 'No results found'}
            </span>
          )}
          <span className="emoji-search-icon" />
          {term && (
            <button
              type="button"
              className="emoji-clear"
              aria-label="Clear"
              title="Clear"
              onClick={clear}
            />
          )}
        </div>
        {skinTones && (
          <div className="emoji-tones" data-open={toneOpen || undefined}>
            <div ref={toneButtons}>
              {tones.map(([label, value], at) => (
                <button
                  key={label}
                  type="button"
                  tabIndex={toneOpen || tone === value ? 0 : -1}
                  aria-pressed={tone === value}
                  aria-label={`Skin tone ${label}`}
                  style={{
                    transform: `translateX(${toneOpen ? -at * toneWidth : 0}px)${toneOpen && tone === value ? ' scale(1.3)' : ''}`,
                  }}
                  onClick={() => {
                    setToneOpen(!toneOpen);
                    if (!toneOpen) return;
                    setTone(value);
                    input.current?.focus();
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      <div
        ref={tabs}
        className="emoji-tabs"
        role="tablist"
        aria-label="Category navigation"
        aria-orientation="horizontal"
        data-searching={text ? Boolean(term) : undefined}
      >
        {categories.map(({ id, label, Icon }, at) => (
          <button
            key={id}
            type="button"
            role="tab"
            tabIndex={term || at === active ? -1 : 0}
            aria-label={label}
            aria-selected={at === active}
            onClick={() => {
              body.current!.scrollTop = sections[at].top;
            }}
          >
            <Icon aria-hidden="true" />
          </button>
        ))}
      </div>
      <div
        ref={body}
        className="emoji-body"
        onScroll={(event) => {
          setScroll(event.currentTarget.scrollTop);
          closePopups();
        }}
        onContextMenu={(event) => {
          if (pressed.current) event.preventDefault();
        }}
        onPointerOver={(event) => {
          if (!keyboard.current) hover(event);
        }}
        onPointerMove={(event) => {
          if (!keyboard.current) return;
          keyboard.current = false;
          hover(event);
        }}
      >
        <div
          className="emoji-forms"
          data-open={forms.length > 0 || undefined}
          data-up={popup?.up || undefined}
          style={{ top: forms.length ? popup?.top : -popupHeight }}
        >
          {forms
            .filter((form) => canDraw(form, popup?.emoji.version))
            .map((form) => (
              <button
                key={form}
                type="button"
                className="emoji-cell"
                aria-label={popup?.emoji.name}
                onClick={() => pick(form, popup?.emoji.name ?? '')}
              >
                <span>{form}</span>
              </button>
            ))}
          <span className="emoji-pointer" style={{ left: popup?.left }} />
        </div>
        <div ref={list} role="grid">
          {sections.map(({ emoji, contentHeight, first, cells }, group) => (
            <div
              key={categories[group].id}
              role="rowgroup"
              aria-label={categories[group].label}
              hidden={!emoji.length}
            >
              <h2 aria-hidden="true">{categories[group].label}</h2>
              <div role={cells.length ? 'row' : 'none'} style={{ height: contentHeight }}>
                {cells.map((item, at) => {
                  const index = first + at;
                  const form = formOf(item);
                  const several = skinTones && item.forms.length > 1;
                  return (
                    <button
                      key={item.at}
                      type="button"
                      role="gridcell"
                      className="emoji-cell"
                      data-cell={`${group}-${index}`}
                      data-forms={several || undefined}
                      aria-label={item.name}
                      style={{
                        top: Math.floor(index / columns) * size,
                        insetInlineStart: Math.round((index % columns) * (size + gap)),
                      }}
                      onClick={() => pick(form, item.name)}
                      onPointerDown={
                        several
                          ? (event) => press(event, () => openPopup(item, group, index))
                          : undefined
                      }
                    >
                      <span>{form}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {term && !count && <div className="emoji-empty">No results found</div>}
      </div>
    </aside>
  );
}
