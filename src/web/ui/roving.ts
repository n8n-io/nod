import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react';

export const rovingItem = { tabIndex: -1, 'data-composite-item': '' };
const off = ':disabled,[aria-disabled="true"]';

export function useRoving(edges = true, skipped = off) {
  const root = useRef<HTMLDivElement>(null);
  const stop = useRef<{ item?: HTMLElement; index: number }>({ index: 0 });
  const items = () => [
    ...(root.current?.querySelectorAll<HTMLElement>('[data-composite-item]') ?? []),
  ];
  function settle(item: HTMLElement | undefined) {
    const all = items();
    stop.current = { item, index: Math.max(0, all.indexOf(item!)) };
    for (const other of all) other.tabIndex = other === item ? 0 : -1;
  }
  useLayoutEffect(() => {
    const all = items();
    const free = all.filter((item) => !item.matches(off));
    const { item, index } = stop.current;
    settle(
      all.find((other) => other === document.activeElement) ??
        free.find((other) => other.ariaSelected === 'true') ??
        free.find((other) => other === (all.includes(item!) ? item : all[index])) ??
        free[0] ??
        all[index],
    );
  });
  return {
    ref: root,
    onFocus(event: FocusEvent) {
      const item = items().find((other) => other === event.target);
      if (item) settle(item);
    },
    onKeyDown(event: KeyboardEvent) {
      if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      const all = items();
      if (!all.includes(event.target as HTMLElement)) return;
      const free = all.filter((item) => item === event.target || !item.matches(skipped));
      const index = free.indexOf(event.target as HTMLElement);
      const next =
        event.key === 'ArrowRight'
          ? free[(index + 1) % free.length]
          : event.key === 'ArrowLeft'
            ? free.at(index - 1)
            : edges && event.key === 'Home'
              ? free[0]
              : edges && event.key === 'End'
                ? free.at(-1)
                : undefined;
      if (!next || next === event.target) return;
      event.preventDefault();
      event.stopPropagation();
      settle(next);
      queueMicrotask(() => next.focus());
    },
  };
}
