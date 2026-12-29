import { useEffect } from 'react';
import data from 'emoji-picker-react/dist/data/emojis-en';

const cell = 32;
const face = '😀';
const flag = '🇺🇸';
const drawn = new Map<string, boolean>();
const missingVersions = new Set<string>();
let canvas: CanvasRenderingContext2D | null | undefined;
let widest = 0;
let missing = 0;

export const emojiText = (unified: string) =>
  String.fromCodePoint(...unified.split('-').map((part) => parseInt(part, 16)));

function prepare(context: CanvasRenderingContext2D) {
  context.font =
    '24px "Segoe UI Emoji", "Segoe UI Symbol", "Segoe UI", "Apple Color Emoji", "Twemoji Mozilla", "Noto Color Emoji", "EmojiOne Color", "Android Emoji"';
  context.textBaseline = 'top';
}

function check(context: CanvasRenderingContext2D, emoji: string[]) {
  const height = emoji.length * cell;
  const plain = emoji.map((text) => text.replace(/[\u{e0020}-\u{e007f}]/gu, ''));
  const narrow = emoji.map((text) => {
    const { width } = context.measureText(text);
    return width > 0 && width < widest;
  });
  context.canvas.width = cell;
  context.canvas.height = 2 * height;
  prepare(context);
  const draw = (text: string, top: number, ink: string) => {
    context.save();
    context.beginPath();
    context.rect(0, top, cell, cell);
    context.clip();
    context.fillStyle = ink;
    context.fillText(text, 0, top);
    context.restore();
  };
  emoji.forEach((text, at) => {
    draw(text, at * cell, '#000');
    draw(plain[at], at * cell + height, text === plain[at] ? '#f00' : '#000');
  });
  const pixels = new Uint32Array(context.getImageData(0, 0, cell, 2 * height).data.buffer);
  emoji.forEach((text, at) => {
    const from = at * cell * cell;
    const shape = pixels.subarray(from, from + cell * cell);
    const same = shape.every((pixel, index) => pixel === pixels[from + height * cell + index]);
    const found = narrow[at] && shape.some(Boolean) && same === (text === plain[at]);
    drawn.set(text, found);
    if (!found) missing += 1;
  });
}

function start() {
  canvas = null;
  try {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!context) return;
    prepare(context);
    widest = 1.5 * context.measureText(face).width;
    const samples = new Map<string, string>();
    for (const { a = '', u } of Object.values(data.emojis).flat())
      if (!samples.has(a)) samples.set(a, emojiText(u));
    check(context, [face, flag, ...samples.values()]);
    if (!drawn.get(face)) return;
    for (const [version, text] of samples) if (!drawn.get(text)) missingVersions.add(version);
    canvas = context;
  } catch {
    canvas = null;
  }
}

export function canDraw(text: string, version = '') {
  if (canvas === undefined) start();
  if (!canvas) return true;
  return (
    drawn.get(text) ??
    !(
      missingVersions.has(version) ||
      (!drawn.get(flag) && /^(?:\p{RI}{2}$|\u{1f3f4}\u{e0067})/u.test(text))
    )
  );
}

export function useEmojiCheck(shown: string[], onMissing: (count: number) => void) {
  useEffect(() => {
    let live = true;
    const waiting = canvas ? shown.filter((text) => !drawn.has(text)) : [];
    const next = () => {
      if (!live) return;
      try {
        if (canvas && waiting.length) check(canvas, waiting.splice(0, 16));
      } catch {
        canvas = null;
      }
      if (canvas && waiting.length) later(next);
      else onMissing(missing);
    };
    const later =
      typeof window.requestIdleCallback === 'function'
        ? (run: () => void) => window.requestIdleCallback(run, { timeout: 500 })
        : (run: () => void) => window.setTimeout(run);
    if (waiting.length) later(next);
    else onMissing(missing);
    return () => {
      live = false;
    };
  });
}
