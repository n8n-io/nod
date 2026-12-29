import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { hiddenInput } from './props';

const places = (value: number) => String(value).split('.')[1]?.length ?? 0;
const later = ['ArrowRight', 'ArrowUp', 'PageUp'];
const earlier = ['ArrowLeft', 'ArrowDown', 'PageDown'];

export function Slider({
  className,
  controlClassName,
  thumbClassName,
  label,
  valueText,
  value,
  min = 0,
  max,
  step,
  disabled,
  onValueChange,
  onKeyDown,
  children,
}: {
  className?: string;
  controlClassName?: string;
  thumbClassName?: string;
  label: string;
  valueText?: string;
  value: number;
  min?: number;
  max: number;
  step: number;
  disabled?: boolean;
  onValueChange(value: number): void;
  onKeyDown?(event: KeyboardEvent<HTMLInputElement>): void;
  children?: ReactNode;
}) {
  const thumb = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const grip = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const change = (next: number) => {
    const kept = Math.min(max, Math.max(min, next));
    if (!Number.isNaN(kept) && kept !== value) onValueChange(kept);
  };
  const snap = (at: number) =>
    Number((Math.round((at - min) / step) * step + min).toFixed(places(step)));
  const follow = (event: PointerEvent) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (event.clientX - grip.current - left) / width));
    change(snap(min + (max - min) * share));
  };
  const state = {
    'data-dragging': dragging ? '' : undefined,
    'data-disabled': disabled ? '' : undefined,
    'data-orientation': 'horizontal',
  };
  return (
    <div role="group" className={className} {...state}>
      <div
        className={controlClassName}
        {...state}
        onPointerDown={(event) => {
          if (disabled || event.button) return;
          const { left, width } = thumb.current!.getBoundingClientRect();
          const held = thumb.current!.contains(event.target as Node);
          grip.current = held ? event.clientX - left - width / 2 : 0;
          if (document.activeElement === input.current) event.preventDefault();
          else
            requestAnimationFrame(() =>
              input.current?.focus({ preventScroll: true, focusVisible: false }),
            );
          setDragging(true);
          if (!held) follow(event);
          if (event.pointerId) event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (dragging && event.buttons) follow(event);
          else setDragging(false);
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        {children}
        <div
          ref={thumb}
          className={thumbClassName}
          {...state}
          style={{
            position: 'absolute',
            insetInlineStart: `${((value - min) * 100) / (max - min)}%`,
            top: '50%',
            translate: '-50% -50%',
            zIndex: focused ? 1 : undefined,
          }}
        >
          <input
            ref={input}
            type="range"
            aria-label={label}
            aria-orientation="horizontal"
            aria-valuenow={value}
            aria-valuetext={valueText}
            disabled={disabled}
            min={min}
            max={max}
            step={step}
            value={value}
            style={{ ...hiddenInput, top: 0, width: '100%', height: '100%' }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(event) => change(event.currentTarget.valueAsNumber)}
            onKeyDown={(event) => {
              onKeyDown?.(event);
              const { key, shiftKey, currentTarget } = event;
              const way = later.includes(key) ? 1 : earlier.includes(key) ? -1 : 0;
              if (event.defaultPrevented || (!way && key !== 'Home' && key !== 'End')) return;
              event.preventDefault();
              event.stopPropagation();
              if (!currentTarget.matches(':focus-visible')) {
                currentTarget.blur();
                currentTarget.focus({ preventScroll: true, focusVisible: true });
              }
              const by = shiftKey || key.startsWith('Page') ? 10 : step;
              change(
                way
                  ? Number((snap(value) + way * by).toFixed(places(step)))
                  : key === 'Home'
                    ? min
                    : max,
              );
            }}
          />
        </div>
      </div>
    </div>
  );
}
