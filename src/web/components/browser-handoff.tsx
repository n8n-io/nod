import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Keyboard, LockKeyhole, Maximize2, Minimize2, RotateCw } from './icons';
import type {
  BrowserHandoffField,
  BrowserHandoffInput,
  BrowserHandoffPage,
} from '../../shared/browser-handoff';
import { ApiError, api, apiStream, errorMessage } from '../lib/api';
import { browserFrames } from '../lib/browser-frames';
import { analyticsForCurrentSession } from '../lib/analytics';
import { isPrimaryModifier } from '../lib/navigation';
import { BrandMark } from './brand';
import {
  aimed,
  backFromEmpty,
  codeInput,
  graphemes,
  controlFor,
  keyboardFor,
  keyboardKinds,
  keyboards,
  movedOn,
  onField,
  pageFormatted,
  picked,
  shadowEdit,
  type KeyboardKind,
  type MovedFrom,
} from '../lib/browser-handoff';
import {
  BrowserHandoffFieldBar,
  BrowserHandoffPicker,
  type BrowserHandoffControl,
} from './browser-handoff-field';
import { Button, Loading } from './ui';

const namedKeys = new Set([
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const buttons = ['left', 'middle', 'right'] as const;
const batchBytes = 64 * 1024;
const textPiece = 2000;
const encoder = new TextEncoder();
const revealed = new Set<string>();

function phoneScreen() {
  if (!window.matchMedia('(pointer: coarse)').matches || window.innerWidth > 600) return '';
  const width = Math.max(240, Math.round(window.innerWidth));
  const height = Math.min(1400, Math.max(240, Math.round(window.innerHeight - 112)));
  return `&width=${width}&height=${height}`;
}

async function post<T = unknown>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  try {
    return await api<T>(path, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(75_000)])
        : AbortSignal.timeout(75_000),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError')
      throw new Error(
        'The browser did not confirm this request. Check the page before trying again.',
      );
    throw error;
  }
}

export function BrowserHandoff({
  turnId,
  paused = false,
  onKeep,
}: {
  turnId: string;
  paused?: boolean;
  onKeep?(keep: boolean): void;
}) {
  const screen = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const shadow = useRef<BrowserHandoffControl>(null);
  const sentinels = useRef(new Map<KeyboardKind, HTMLInputElement | HTMLTextAreaElement>());
  const typed = useRef('');
  const drag = useRef<{ x: number; y: number } | null>(null);
  const fieldKind = useRef<KeyboardKind>('text');
  const fields = useRef<BrowserHandoffPage['fields']>(undefined);
  const reported = useRef('');
  const fieldRef = useRef<BrowserHandoffField>(undefined);
  const fieldValueRef = useRef('');
  const freshField = useRef(false);
  const typedLast = useRef(false);
  const composed = useRef(false);
  const composing = useRef(false);
  const tapTyping = useRef(false);
  const typedStates = useRef<string[]>([]);
  const held = useRef<BrowserHandoffInput[]>([]);
  const holding = useRef<number | undefined>(undefined);
  const resync = useRef(false);
  const keyboardMode = useRef(false);
  const lastEdit = useRef(0);
  const pageValue = useRef<{ id: string; value: string }>(undefined);
  const focusShadow = useRef(false);
  const opening = useRef(0);
  const awaited = useRef(false);
  const clicking = useRef<number | undefined>(undefined);
  const waiting = useRef<BrowserHandoffPage | undefined>(undefined);
  const tapsSeen = useRef<number | undefined>(undefined);
  const handing = useRef<number | undefined>(undefined);
  const tapped = useRef(false);
  const tapAt = useRef({ x: 0, y: 0 });
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [field, setField] = useState<BrowserHandoffField>();
  const [fieldValue, setFieldValue] = useState('');
  const [movedFrom, setMovedFrom] = useState<MovedFrom>();
  const [editing, setEditing] = useState(false);
  const [visibleBottom, setVisibleBottom] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const pending = useRef<BrowserHandoffInput[]>([]);
  const sending = useRef<Promise<void> | null>(null);
  const lifetime = useRef(new AbortController());
  const clipboardCopies = useRef(
    new Map<
      BrowserHandoffInput,
      { resolve(value: Blob): void; reject(reason: unknown): void; writing: Promise<void> }
    >(),
  );
  const imageLoad = useRef<{
    url: string;
    resolve: () => void;
    reject: (reason: unknown) => void;
  } | null>(null);
  const pressed = useRef<{ x: number; y: number; button: (typeof buttons)[number] } | null>(null);
  const pasteFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pasteToken = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [live, setLive] = useState(false);
  const [shown, setShown] = useState(false);
  const [failures, setFailures] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState<'back' | 'reload' | 'resize' | null>(null);
  const [returning, setReturning] = useState(false);
  const [closed, setClosed] = useState(false);
  const [returned, setReturned] = useState(false);
  const [expanded, setExpanded] = useState(touch);
  const [phone, setPhone] = useState(phoneScreen);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [frame, setFrame] = useState('');
  const [origin, setOrigin] = useState<string>();
  const [savable, setSavable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const unavailable = failures >= 3;

  function clearPasteFallback() {
    pasteToken.current += 1;
    if (pasteFallback.current === null) return;
    clearTimeout(pasteFallback.current);
    pasteFallback.current = null;
  }

  function stopInput(controller: AbortController = lifetime.current) {
    clearPasteFallback();
    controller.abort();
    pending.current.length = 0;
    for (const copy of clipboardCopies.current.values()) copy.reject(controller.signal.reason);
    clipboardCopies.current.clear();
  }

  useEffect(() => {
    if (closed) return;
    if (lifetime.current.signal.aborted) lifetime.current = new AbortController();
    const controller = lifetime.current;
    return () => stopInput(controller);
  }, [closed]);

  function flush(): Promise<void> {
    const signal = lifetime.current.signal;
    sending.current ??= (async () => {
      while (pending.current.length && !signal.aborted) {
        const inputs: BrowserHandoffInput[] = [];
        let bytes = 0;
        for (const input of pending.current) {
          const size = encoder.encode(JSON.stringify(input)).length;
          if (
            inputs.length &&
            (bytes + size > batchBytes || input.type === 'copy' || inputs.at(-1)?.type === 'copy')
          )
            break;
          inputs.push(input);
          bytes += size;
        }
        pending.current.splice(0, inputs.length);
        try {
          const result = await post<{ copiedText?: string }>(
            '/api/browser-handoff',
            { turnId, inputs },
            signal,
          );
          if (signal.aborted) return;
          if (inputs.some((input) => input.type !== 'mouse' || input.event !== 'move'))
            setError('');
          const copy = inputs.find((input) => input.type === 'copy');
          const deferred = copy ? clipboardCopies.current.get(copy) : undefined;
          const copiedText =
            typeof result.copiedText === 'string' && result.copiedText.length
              ? result.copiedText
              : undefined;
          if (copy) clipboardCopies.current.delete(copy);
          if (deferred) {
            if (copiedText) {
              void deferred.writing.catch(() => {
                if (!signal.aborted)
                  setError('The selected text could not be copied to your clipboard.');
              });
              deferred.resolve(new Blob([copiedText], { type: 'text/plain' }));
            } else deferred.reject(new Error('No selected text.'));
          } else if (copy && copiedText)
            try {
              void navigator.clipboard.writeText(copiedText).catch(() => {
                if (!signal.aborted)
                  setError('The selected text could not be copied to your clipboard.');
              });
            } catch {
              setError('The selected text could not be copied to your clipboard.');
            }
        } catch (reason) {
          if (signal.aborted) return;
          for (const input of [...inputs, ...pending.current]) {
            const deferred = clipboardCopies.current.get(input);
            if (!deferred) continue;
            clipboardCopies.current.delete(input);
            deferred.reject(reason);
          }
          setError(errorMessage(reason));
          setLive(false);
          pending.current.length = 0;
          setAttempt((value) => value + 1);
          throw reason;
        }
      }
    })().finally(() => {
      sending.current = null;
      if (pending.current.length && !signal.aborted) void flush().catch(() => {});
    });
    return sending.current;
  }

  function queue(input: BrowserHandoffInput) {
    if (!live || returning || loading) return;
    const queued = pending.current;
    const last = queued.at(-1);
    if (
      last?.type === 'mouse' &&
      last.event === 'move' &&
      input.type === 'mouse' &&
      input.event === 'move'
    )
      queued[queued.length - 1] = input;
    else if (last?.type === 'wheel' && input.type === 'wheel')
      queued[queued.length - 1] = {
        type: 'wheel',
        deltaX: last.deltaX + input.deltaX,
        deltaY: last.deltaY + input.deltaY,
      };
    else if (
      last?.type === 'text' &&
      input.type === 'text' &&
      last.field === input.field &&
      last.text.length + input.text.length <= textPiece
    )
      queued[queued.length - 1] = { ...last, text: last.text + input.text };
    else if (last?.type === 'code' && input.type === 'code' && last.field === input.field)
      queued[queued.length - 1] = input;
    else queued.push(input);
    void flush().catch(() => {});
  }

  const latestQueue = useRef(queue);
  latestQueue.current = queue;

  function zoom(element: HTMLImageElement) {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height || !naturalSize.width || !naturalSize.height) return null;
    return {
      box,
      scale: Math.min(box.width / naturalSize.width, box.height / naturalSize.height),
    };
  }

  function point(element: HTMLImageElement, clientX: number, clientY: number) {
    const shown = zoom(element);
    if (!shown) return null;
    const { box, scale } = shown;
    const width = naturalSize.width * scale;
    const height = naturalSize.height * scale;
    const x = (clientX - box.left - (box.width - width) / 2) / width;
    const y = (clientY - box.top - (box.height - height) / 2) / height;
    return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y };
  }

  function over([left, top, width, height]: readonly [number, number, number, number]) {
    const element = picture.current;
    const shown = element && zoom(element);
    const frame = screen.current?.getBoundingClientRect();
    if (!shown || !frame) return undefined;
    const drawnWidth = naturalSize.width * shown.scale;
    const drawnHeight = naturalSize.height * shown.scale;
    const x = shown.box.left + (shown.box.width - drawnWidth) / 2 - frame.left;
    const y = shown.box.top + (shown.box.height - drawnHeight) / 2 - frame.top;
    return {
      left: x + left * drawnWidth,
      top: y + top * drawnHeight,
      width: width * drawnWidth,
      height: height * drawnHeight,
    };
  }

  function holder() {
    const active = document.activeElement;
    if (active && active === shadow.current) return shadow.current;
    return [...sentinels.current.values()].find((input) => input === active);
  }

  function forget() {
    typed.current = '';
    typedStates.current = [];
    for (const input of sentinels.current.values()) input.value = '';
  }

  function typeHere() {
    for (const input of sentinels.current.values()) input.disabled = false;
    if (!holder()) opening.current = performance.now() + 400;
    const next = sentinels.current.get(fieldKind.current);
    if (next && document.activeElement !== next) forget();
    next?.focus({ preventScroll: true });
  }

  function handShadow() {
    if (!focusShadow.current || !shadow.current || composing.current) return;
    window.clearTimeout(handing.current);
    const wait = opening.current - performance.now();
    if (wait > 0) {
      handing.current = window.setTimeout(handShadow, wait);
      return;
    }
    focusShadow.current = false;
    const current = fieldRef.current;
    const from = holder();
    if (from && from !== shadow.current) {
      // Keys typed right after the tap reached the page through the hidden field.
      // The field above the keyboard starts from them.
      if (tapTyping.current && typed.current && current && !picked(current)) {
        const value = typedOver(fieldValueRef.current);
        resync.current = true;
        fieldValueRef.current = current.row ? codeInput(value, current.length).text : value;
        setFieldValue(fieldValueRef.current);
        freshField.current = false;
        typedLast.current = true;
      }
      forget();
    }
    tapTyping.current = false;
    shadow.current.focus({ preventScroll: true });
    if (fieldRef.current && picked(fieldRef.current))
      try {
        (shadow.current as HTMLSelectElement).showPicker();
      } catch {}
  }

  function focused(next: BrowserHandoffField | null) {
    const left = fieldRef.current;
    if (!next) {
      if (!keyboardMode.current) holder()?.blur();
      fieldRef.current = undefined;
      setField(undefined);
      setMovedFrom(undefined);
      return;
    }
    keyboardMode.current = false;
    const before = pageValue.current?.id === next.id ? pageValue.current.value : undefined;
    pageValue.current = { id: next.id, value: next.value };
    fieldKind.current = keyboardFor(next.kind);
    if (left?.id !== next.id) {
      const value = fieldValueRef.current;
      setMovedFrom((was) =>
        typedLast.current && left && value ? movedOn(was, left, next, value) : undefined,
      );
      fieldValueRef.current = next.value;
      setFieldValue(next.value);
      freshField.current = true;
    } else if (
      !typingNow() &&
      ((resync.current && readable(next)) ||
        caughtUp(next, before) ||
        pageFormatted(fieldValueRef.current, next.value))
    ) {
      resync.current = false;
      fieldValueRef.current = next.value;
      setFieldValue(next.value);
    }
    if (left && holder() === shadow.current && controlFor(left) !== controlFor(next)) typeHere();
    fieldRef.current = next;
    setField(next);
    showTyped();
    if (holder()) focusShadow.current = true;
  }

  function clickDone() {
    window.clearTimeout(clicking.current);
    clicking.current = undefined;
    const next = waiting.current;
    waiting.current = undefined;
    if (next) report(next);
  }

  function report(next: BrowserHandoffPage) {
    if (clicking.current !== undefined) {
      waiting.current = next;
      return;
    }
    fields.current = next.fields;
    const tappedOn = next.taps !== tapsSeen.current;
    if (tappedOn) {
      tapsSeen.current = next.taps;
      awaited.current = false;
    }
    const mark = JSON.stringify([next.focus, next.taps, next.typed]);
    if (mark !== reported.current) {
      reported.current = mark;
      focused(next.focus);
    }
    if (!tappedOn || !held.current.length) return;
    // Keys typed before the page reported the tapped field go to that field only.
    window.clearTimeout(holding.current);
    const typedFirst = held.current;
    held.current = [];
    // Reports arrive in the stream's closure; the current render's queue knows the view is live.
    for (const input of typedFirst) latestQueue.current(aimed(input, next.focus?.id));
  }

  function readable(field: BrowserHandoffField) {
    return field.kind !== 'password' && !field.masked && !field.truncated;
  }

  // Typing from the hidden field right after a tap waits for the report of the tapped field.
  // It never lands in the field that had the focus before a tap the browser dropped.
  function typedInput(input: BrowserHandoffInput) {
    if (awaited.current && tapTyping.current) {
      held.current.push(input);
      window.clearTimeout(holding.current);
      holding.current = window.setTimeout(() => {
        held.current = [];
      }, 2000);
      return;
    }
    if (tapTyping.current && fieldRef.current) return send(input);
    queue(input);
  }

  // Every typed input brings a new report. Once nothing is on its way, the page value is taken
  // When it is the start of the phone field's value (the page refused the rest) or continues it.
  function caughtUp(field: BrowserHandoffField, before: string | undefined) {
    const value = fieldValueRef.current;
    return (
      readable(field) &&
      !pending.current.length &&
      !sending.current &&
      field.value !== value &&
      (value.startsWith(field.value) ||
        field.value.startsWith(value) ||
        // The page changed the value itself, as a clear button does.
        (before !== undefined && field.value !== before))
    );
  }

  // A keyboard can keep composing for a long time without ending.
  // Samsung Keyboard composes across syllables, so only a recent edit counts as typing.
  function typingNow() {
    return (composed.current || composing.current) && performance.now() - lastEdit.current < 1500;
  }

  // What the page holds once the keys typed in the hidden field since the tap have reached it.
  // The page may have reported a state from the middle of a composed word ("ㅎ" for "하").
  function typedOver(known: string) {
    const partial = typedStates.current
      .filter((state) => state && known.endsWith(state))
      .sort((a, b) => b.length - a.length)[0];
    if (known.endsWith(typed.current)) return known;
    return partial
      ? known.slice(0, known.length - partial.length) + typed.current
      : known + typed.current;
  }

  // While the hidden field still holds the typing after a tap, the field above shows it.
  // It follows every change, also in the middle of a composed word.
  function showTyped() {
    const current = fieldRef.current;
    if (!tapTyping.current || !typed.current || !current || picked(current)) return;
    if (holder() === shadow.current) return;
    setFieldValue(typedOver(fieldValueRef.current));
  }

  function send(input: BrowserHandoffInput) {
    queue(aimed(input, fieldRef.current?.id));
  }

  function edit(text: string, composing = false) {
    composed.current = composing;
    lastEdit.current = performance.now();
    resync.current = false;
    const current = fieldRef.current;
    if (!current) return;
    const value = current.row ? codeInput(text, current.length).text : text;
    if (value === fieldValueRef.current) return;
    typedLast.current = true;
    for (const input of current.row
      ? [codeInput(value, current.length)]
      : shadowEdit(
          fieldValueRef.current,
          value,
          freshField.current && !composing,
          !current.truncated && !composing,
        ))
      send(input);
    freshField.current = false;
    fieldValueRef.current = value;
    setFieldValue(value);
  }

  function settle() {
    const control = shadow.current;
    const current = fieldRef.current;
    if (control && current && !picked(current) && document.activeElement === control)
      edit(control.value);
  }

  function choose(value: string) {
    fieldValueRef.current = value;
    setFieldValue(value);
    send({ type: 'choose', value });
  }

  function step(direction: 'previous' | 'next') {
    settle();
    typedLast.current = false;
    send({ type: 'key', key: direction === 'next' ? 'Tab' : 'Shift+Tab' });
    shadow.current?.focus({ preventScroll: true });
  }

  function clicked(event: React.MouseEvent<HTMLImageElement>) {
    const shown = zoom(event.currentTarget);
    if (
      touch &&
      tapped.current &&
      shown &&
      onField(fields.current, tapAt.current, {
        x: 8 / (naturalSize.width * shown.scale),
        y: 8 / (naturalSize.height * shown.scale),
      })
    ) {
      const current = fieldRef.current;
      if (awaited.current) {
        typeHere();
        tapTyping.current = true;
        keyboardMode.current = false;
      } else if (current && document.activeElement !== shadow.current) {
        if (picked(current)) opening.current = 0;
        else typeHere();
        focusShadow.current = true;
        handShadow();
      }
    }
    tapped.current = false;
    if (clicking.current !== undefined) clickDone();
  }

  function retype(next: string) {
    const before = graphemes(typed.current);
    const after = graphemes(next);
    let same = 0;
    while (same < before.length && same < after.length && before[same] === after[same]) same++;
    for (let index = same; index < before.length; index++)
      typedInput({ type: 'key', key: 'Backspace' });
    const text = after.slice(same).join('');
    if (text) typedInput({ type: 'text', text });
    typed.current = next;
    typedStates.current.push(next);
    lastEdit.current = performance.now();
    showTyped();
  }

  function typing(event: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const [line = '', ...rest] = event.currentTarget.value.split('\n');
    retype(line);
    if (rest.length) {
      typedInput({ type: 'key', key: 'Enter' });
      return forget();
    }
    if (!(event.nativeEvent as InputEvent).isComposing && line.length > 64) forget();
  }

  function typingKey(event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.key === 'Backspace' || !namedKeys.has(event.key))
      return;
    event.preventDefault();
    typedInput({ type: 'key', key: `${event.shiftKey ? 'Shift+' : ''}${event.key}` });
    forget();
  }

  function mouse(event: React.MouseEvent<HTMLImageElement>, kind: 'move' | 'down' | 'up') {
    const at = point(event.currentTarget, event.clientX, event.clientY);
    const button = buttons[event.button];
    if (kind !== 'move' && !button) return event.preventDefault();
    if (!at) return;
    if (kind === 'down') {
      typedLast.current = false;
      if (holder()) {
        // On a phone the keyboard stays up; on a computer the screen takes the keys again.
        if (touch) event.preventDefault();
        forget();
      }
      if (!touch) screen.current?.focus();
      pressed.current = { ...at, button };
    }
    if (kind === 'up') pressed.current = null;
    // A press names the size of the picture it was made on.
    // The browser drops it when another view has laid the page out differently since.
    const size: [number, number] | undefined =
      kind === 'down' && naturalSize.width && naturalSize.height
        ? [naturalSize.width, naturalSize.height]
        : undefined;
    queue({
      type: 'mouse',
      event: kind,
      ...at,
      ...(kind === 'move' ? {} : { button }),
      ...(size ? { size } : {}),
    });
    if (kind !== 'up' || !touch) return;
    tapped.current = true;
    tapAt.current = at;
    awaited.current = true;
    window.clearTimeout(clicking.current);
    clicking.current = window.setTimeout(clickDone, 350);
  }

  function release() {
    const held = pressed.current;
    pressed.current = null;
    if (held) queue({ type: 'mouse', event: 'up', x: held.x, y: held.y, button: held.button });
  }

  function copy() {
    if (!live || returning || loading) return;
    const input: BrowserHandoffInput = { type: 'copy' };
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      let resolve!: (value: Blob) => void;
      let reject!: (reason: unknown) => void;
      const data = new Promise<Blob>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      try {
        const writing = navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })]);
        void writing.catch(() => {});
        clipboardCopies.current.set(input, { resolve, reject, writing });
      } catch {}
    }
    queue(input);
  }

  function key(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const mac = /Mac|iPhone|iPad/.test(window.navigator.platform);
    if (
      event.key.length === 1 &&
      !event.metaKey &&
      (event.getModifierState('AltGraph') || (!event.ctrlKey && (!event.altKey || mac)))
    ) {
      event.preventDefault();
      return queue({ type: 'text', text: event.key });
    }
    if (event.altKey) return;
    const letter = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (!isPrimaryModifier(event, mac) || !/^[a-z0-9]$/.test(letter)) return;
      if (letter === 'v') {
        if (typeof navigator.clipboard?.readText === 'function') {
          clearPasteFallback();
          const token = pasteToken.current;
          pasteFallback.current = setTimeout(() => {
            pasteFallback.current = null;
            if (pasteToken.current !== token || lifetime.current.signal.aborted) return;
            void navigator.clipboard
              .readText()
              .then((text) => {
                if (text && pasteToken.current === token && !lifetime.current.signal.aborted)
                  pasteText(text);
              })
              .catch(() => {});
          }, 0);
        }
        return;
      }
      event.preventDefault();
      if (letter === 'c' && !event.shiftKey) return copy();
      return queue({ type: 'key', key: `Control+${event.shiftKey ? 'Shift+' : ''}${letter}` });
    }
    if (namedKeys.has(event.key)) {
      event.preventDefault();
      return queue({
        type: 'key',
        key: `${event.shiftKey ? 'Shift+' : ''}${event.key}`,
      });
    }
  }

  function pasteText(raw: string) {
    const text = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    for (const piece of text.match(/[\s\S]{1,2000}/gu) ?? []) queue({ type: 'text', text: piece });
  }

  function paste(event: ClipboardEvent | React.ClipboardEvent<HTMLDivElement>) {
    clearPasteFallback();
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain');
    if (text) pasteText(text);
  }

  async function navigate(action: 'back' | 'reload') {
    const capture = analyticsForCurrentSession();
    setLoading(action);
    try {
      await flush();
      await post('/api/browser-handoff/navigate', { turnId, action });
      capture('browser_handoff_action', { action });
      setError('');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(null);
    }
  }

  async function done() {
    if (paused) return;
    const capture = analyticsForCurrentSession();
    setReturning(true);
    onKeep?.(true);
    try {
      await flush();
      const result = await post<{ savableLogin?: { host: string } }>('/api/browser-handoff/done', {
        turnId,
      });
      setSavable(Boolean(result.savableLogin));
      onKeep?.(Boolean(result.savableLogin));
      capture('browser_handoff_action', { action: 'done' });
      setReturned(true);
      stopInput();
      setClosed(true);
    } catch (reason) {
      onKeep?.(false);
      setError(errorMessage(reason));
    } finally {
      setReturning(false);
    }
  }

  async function saveLogin() {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await post('/api/browser-handoff/save-login', { turnId });
      setSaved(true);
    } catch (reason) {
      setSaveError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  async function resize(value: boolean) {
    if (returning || loading) return;
    const capture = analyticsForCurrentSession();
    setLoading('resize');
    try {
      await flush();
      setLive(false);
      setShown(false);
      setExpanded(value);
      if (value !== expanded)
        capture('browser_handoff_action', { action: value ? 'expand' : 'collapse' });
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(null);
    }
  }

  useEffect(() => {
    if (closed || unavailable) return;
    const controller = new AbortController();
    const viewId = crypto.randomUUID();
    let activeSignal: AbortSignal | undefined = controller.signal;
    let current = '';
    const release = () => {
      if (imageLoad.current?.url === current) imageLoad.current = null;
      if (current) URL.revokeObjectURL(current);
      current = '';
    };
    setLive(false);
    setShown(false);
    setFrame('');
    fields.current = undefined;
    reported.current = '';
    void apiStream(
      `/api/browser-handoff/stream?turnId=${encodeURIComponent(turnId)}&view=${viewId}&pickers=1${phone}`,
      { signal: controller.signal },
      (body, signal) => {
        activeSignal = signal;
        return browserFrames(body, async (bytes) => {
          await new Promise<void>((resolve, reject) => {
            signal?.throwIfAborted();
            const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
            release();
            current = url;
            const finish = (error?: unknown) => {
              window.clearTimeout(timeout);
              signal?.removeEventListener('abort', abort);
              if (imageLoad.current?.url === url) imageLoad.current = null;
              if (error) reject(error);
              else resolve();
            };
            const abort = () => finish(signal?.reason);
            const timeout = window.setTimeout(
              () => finish(new Error('The browser frame did not load.')),
              10_000,
            );
            imageLoad.current = { url, resolve: () => finish(), reject: finish };
            signal?.addEventListener('abort', abort, { once: true });
            setFrame(url);
          });
          const acknowledged = await post<{ origin?: string; page?: BrowserHandoffPage }>(
            '/api/browser-handoff/frame-ack',
            { turnId, view: viewId },
            signal,
          );
          if (signal?.aborted) return;
          setOrigin(acknowledged.origin);
          if (acknowledged.page) report(acknowledged.page);
        });
      },
    )
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setLive(false);
        if (
          activeSignal?.aborted ||
          (reason instanceof DOMException && reason.name === 'AbortError') ||
          (reason instanceof ApiError && reason.status === 423)
        ) {
          stopInput();
          setClosed(true);
          return;
        }
        setFailures((value) => value + 1);
      })
      .finally(release);
    return () => {
      controller.abort();
      release();
    };
  }, [turnId, attempt, closed, expanded, unavailable, phone]);

  useEffect(() => {
    if (!touch) return;
    const turned = () =>
      setPhone((was) => {
        const next = phoneScreen();
        return next.split('&height')[0] === was.split('&height')[0] ? was : next;
      });
    window.addEventListener('resize', turned);
    return () => window.removeEventListener('resize', turned);
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!shown || !element || revealed.has(turnId)) return;
    const reveal = () => {
      if (revealed.has(turnId) || !element.getClientRects().length) return;
      revealed.add(turnId);
      observer?.disconnect();
      element.scrollIntoView({
        block: 'nearest',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
    observer?.observe(element);
    reveal();
    return () => observer?.disconnect();
  }, [shown, turnId]);

  useEffect(() => {
    if (closed || live || failures >= 3) return;
    const timer = window.setTimeout(() => setFailures((value) => value + 1), 15_000);
    return () => window.clearTimeout(timer);
  }, [attempt, closed, live, failures]);

  useEffect(() => {
    if (closed || !failures || failures >= 3) return;
    const timer = window.setTimeout(() => setAttempt((value) => value + 1), 1000);
    return () => window.clearTimeout(timer);
  }, [closed, failures]);

  useEffect(() => {
    if (!touch) return;
    const view = window.visualViewport;
    const update = () => {
      const onShadow = shadow.current !== null && document.activeElement === shadow.current;
      for (const input of sentinels.current.values()) input.disabled = onShadow;
      setEditing(holder() !== undefined);
      setVisibleBottom(view ? view.offsetTop + view.height : window.innerHeight);
    };
    const later = () => window.setTimeout(update, 0);
    const resized = () => {
      update();
      if (!opening.current) return;
      opening.current = 0;
      handShadow();
    };
    update();
    view?.addEventListener('resize', resized);
    view?.addEventListener('scroll', update);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => {
      window.clearTimeout(handing.current);
      window.clearTimeout(clicking.current);
      view?.removeEventListener('resize', resized);
      view?.removeEventListener('scroll', update);
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
    };
  }, []);

  useEffect(handShadow, [field, editing]);

  useEffect(() => {
    if (!touch || !expanded || closed) return;
    document.body.classList.add('browser-handoff-open');
    return () => document.body.classList.remove('browser-handoff-open');
  }, [expanded, closed]);

  useEffect(() => {
    const element = screen.current;
    if (!element || closed) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1;
      queue({
        type: 'wheel',
        deltaX: Math.round(event.deltaX * scale),
        deltaY: Math.round(event.deltaY * scale),
      });
    };
    const touchStart = (event: TouchEvent) => {
      const [finger] = event.touches;
      drag.current = null;
      if (event.touches.length !== 1 || !(event.target instanceof HTMLImageElement)) return;
      drag.current = { x: finger.clientX, y: finger.clientY };
    };
    const touchMove = (event: TouchEvent) => {
      const from = drag.current;
      const [finger] = event.touches;
      if (!from || event.touches.length !== 1 || !(event.target instanceof HTMLImageElement))
        return;
      const shown = zoom(event.target);
      if (!shown) return;
      const deltaX = Math.round((from.x - finger.clientX) / shown.scale);
      const deltaY = Math.round((from.y - finger.clientY) / shown.scale);
      if (!deltaX && !deltaY) return;
      const at = point(event.target, finger.clientX, finger.clientY);
      if (at) queue({ type: 'mouse', event: 'move', ...at });
      queue({ type: 'wheel', deltaX, deltaY });
      drag.current = { x: from.x - deltaX * shown.scale, y: from.y - deltaY * shown.scale };
    };
    const touchEnd = () => {
      drag.current = null;
    };
    const erase = (event: InputEvent) => {
      const field = [...sentinels.current.values()].find((input) => input === event.target);
      if (!field || field.value) return;
      if (event.inputType.startsWith('delete')) queue({ type: 'key', key: 'Backspace' });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('touchstart', touchStart, { passive: true });
    element.addEventListener('touchmove', touchMove, { passive: true });
    element.addEventListener('touchend', touchEnd);
    element.addEventListener('touchcancel', touchEnd);
    element.addEventListener('beforeinput', erase);
    return () => {
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', touchStart);
      element.removeEventListener('touchmove', touchMove);
      element.removeEventListener('touchend', touchEnd);
      element.removeEventListener('touchcancel', touchEnd);
      element.removeEventListener('beforeinput', erase);
    };
  }, [closed, live, expanded, loading, returning, naturalSize]);

  useEffect(() => {
    if (closed) return;
    const onPaste = (event: ClipboardEvent) => {
      const element = screen.current;
      if (!element || document.activeElement !== element) return;
      if (event.defaultPrevented) return;
      paste(event);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [closed, live, loading, returning]);

  useEffect(() => {
    if (!expanded || closed) return;
    if (!touch) screen.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !screen.current?.contains(event.target as Node)
      )
        void resize(false);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [expanded, closed, loading, returning]);

  if (closed)
    return (
      <div className="browser-handoff-feedback">
        <p role="status">
          {returned
            ? 'Control returned to Nod. It will check the page and continue.'
            : 'This browser handoff has ended. Continue in chat.'}
        </p>
        {returned &&
          savable &&
          (saved ? (
            <p role="status">Saved to Vault</p>
          ) : (
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => void saveLogin()}>
              Save login to Vault
            </Button>
          ))}
        {saveError && <p role="alert">{saveError}</p>}
      </div>
    );
  const busy = returning || loading !== null;
  const status = returning
    ? 'Returning control…'
    : unavailable
      ? 'Disconnected'
      : live
        ? 'You have control'
        : failures
          ? 'Reconnecting…'
          : 'Opening browser…';
  const sizeToggle = (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => void resize(!expanded)}
      disabled={busy}
      aria-label={expanded ? 'Shrink browser' : 'Enlarge browser'}
      title={expanded ? 'Shrink browser' : 'Enlarge browser'}
    >
      {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </Button>
  );
  const panel = (
    <div
      ref={dialog}
      className={`browser-handoff${expanded ? ' browser-handoff-expanded' : ''}${touch ? ' browser-handoff-touch' : ''}`}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
      aria-label={expanded ? "Nod's browser" : undefined}
      style={
        expanded && !touch && naturalSize.width
          ? { width: `min(${naturalSize.width + 2}px, calc(100vw - 48px))` }
          : undefined
      }
    >
      <div className="browser-handoff-header">
        <BrandMark small />
        <span className="browser-handoff-title">
          {origin?.startsWith('https:') && <LockKeyhole size={14} aria-hidden="true" />}
          <span>{origin ? new URL(origin).host : 'Browser'}</span>
        </span>
        <span className="browser-handoff-state" role="status" aria-live="polite">
          {status}
        </span>
        {sizeToggle}
      </div>
      <div
        className="browser-handoff-screen"
        ref={screen}
        tabIndex={touch ? undefined : 0}
        role="application"
        aria-disabled={!live || busy}
        aria-label="Nod's browser. Click and type to use it."
        onKeyDown={key}
        onPaste={paste}
      >
        {touch &&
          keyboardKinds.map((kind) => {
            const keep = (input: HTMLInputElement | HTMLTextAreaElement | null) => {
              if (input) sentinels.current.set(kind, input);
              else sentinels.current.delete(kind);
            };
            const shared = {
              className: 'browser-handoff-keyboard',
              'aria-label': "Type in Nod's browser",
              tabIndex: -1,
              autoCapitalize: 'off',
              autoComplete: keyboards[kind].autoComplete,
              autoCorrect: 'off',
              spellCheck: false,
              onInput: typing,
              onCompositionStart: () => {
                composing.current = true;
              },
              onCompositionEnd: () => {
                composing.current = false;
                window.setTimeout(handShadow);
              },
              onKeyDown: typingKey,
            } as const;
            return kind === 'text' ? (
              <textarea key={kind} ref={keep} {...shared} />
            ) : (
              <input
                key={kind}
                ref={keep}
                {...shared}
                type={keyboards[kind].type}
                inputMode={keyboards[kind].inputMode}
              />
            );
          })}
        {!unavailable && (
          <img
            key={attempt}
            ref={picture}
            src={frame || undefined}
            alt="Nod's browser"
            draggable={false}
            hidden={!shown}
            onLoad={(event) => {
              if (imageLoad.current?.url !== event.currentTarget.src) return;
              setLive(true);
              setShown(true);
              setFailures(0);
              const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
              setNaturalSize((size) =>
                size.width === width && size.height === height ? size : { width, height },
              );
              imageLoad.current.resolve();
            }}
            onError={(event) => {
              if (imageLoad.current?.url !== event.currentTarget.src) return;
              imageLoad.current?.reject(new Error('The browser frame could not load.'));
            }}
            onMouseMove={(event) => mouse(event, 'move')}
            onMouseDown={(event) => mouse(event, 'down')}
            onMouseUp={(event) => mouse(event, 'up')}
            onMouseLeave={release}
            onClick={clicked}
            onContextMenu={(event) => event.preventDefault()}
          />
        )}
        {!touch && live && !busy && field?.box && picked(field) && (
          <BrowserHandoffPicker
            key={field.id}
            field={field}
            value={fieldValue}
            control={shadow}
            onChoose={choose}
            open
            className="browser-handoff-over"
            style={over(field.box)}
          />
        )}
        {unavailable ? (
          <div className="browser-handoff-recovery">
            <strong>The browser view could not connect.</strong>
            <p>
              Your task is waiting. Try to reconnect the view. Your last input will not run again.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setFailures(0);
                setShown(false);
                setError('');
                setAttempt((value) => value + 1);
              }}
            >
              Reconnect view
            </Button>
          </div>
        ) : !shown ? (
          <Loading label="Opening Nod's browser…" />
        ) : null}
      </div>
      {error && (
        <p className="browser-handoff-feedback" role="alert">
          {error}
        </p>
      )}
      {touch && live && field && (editing || picked(field)) && (
        <BrowserHandoffFieldBar
          field={field}
          value={fieldValue}
          bottom={visibleBottom}
          control={shadow}
          movedFrom={movedFrom}
          onValue={edit}
          onChoose={choose}
          onKey={(key) => {
            settle();
            send({ type: 'key', key });
          }}
          onBackEmpty={() => {
            const back = backFromEmpty(fieldRef.current);
            if (!back) return;
            typedLast.current = false;
            send(back);
          }}
          onStep={step}
        />
      )}
      <div className="browser-handoff-bar">
        <div className="browser-handoff-actions">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void navigate('back')}
            disabled={!live || busy}
            aria-label="Back"
            title="Back"
          >
            <ArrowLeft size={16} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void navigate('reload')}
            disabled={!live || busy}
            aria-label={loading === 'reload' ? 'Reloading' : 'Reload'}
            title="Reload"
          >
            <RotateCw size={16} className={loading ? 'spin' : undefined} />
          </Button>
          {touch && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                keyboardMode.current = true;
                tapTyping.current = false;
                typeHere();
              }}
              disabled={!live || busy}
              aria-label="Keyboard"
              title="Keyboard"
            >
              <Keyboard size={16} />
            </Button>
          )}
        </div>
        <span>
          {paused
            ? 'Reply in chat to continue this task.'
            : 'Nod is paused while you use this page.'}
        </span>
        <div className="browser-handoff-actions">
          <Button
            onClick={() => void done()}
            disabled={busy || paused}
            title={paused ? 'Paused at the spending limit.' : undefined}
          >
            {returning ? 'Returning…' : 'Return to Nod'}
          </Button>
        </div>
      </div>
    </div>
  );
  if (!expanded) return panel;
  return (
    <>
      <div className="browser-handoff browser-handoff-placeholder">
        <span>Nod's browser is open in a larger view.</span>
        {sizeToggle}
      </div>
      {createPortal(
        <>
          <div className="browser-handoff-overlay" onClick={() => void resize(false)} />
          {panel}
        </>,
        document.body,
      )}
    </>
  );
}
