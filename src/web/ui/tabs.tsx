import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { clsx as cn } from 'clsx';
import type { Size } from './button';
import { rovingItem, useRoving } from './roving';
import './tabs.css';

const Context = createContext<{ value: string; id: string; select(value: string): void } | null>(
  null,
);

export function Tabs<Value extends string>({
  value,
  onValueChange,
  children,
}: {
  value: Value;
  onValueChange(value: NoInfer<Value>): void;
  children: ReactNode;
}) {
  return (
    <Context
      value={{
        value,
        id: useId(),
        select: (next) => next !== value && onValueChange(next as Value),
      }}
    >
      <div className="tabs-root">{children}</div>
    </Context>
  );
}

export function TabsPanel({ value, ...props }: ComponentProps<'div'> & { value: string }) {
  const tabs = useContext(Context)!;
  return (
    tabs.value === value && (
      <div
        role="tabpanel"
        tabIndex={0}
        id={`${tabs.id}panel-${value}`}
        aria-labelledby={`${tabs.id}tab-${value}`}
        {...props}
      />
    )
  );
}

export function TabsList({
  label,
  items,
  variant = 'pills',
  size,
  className,
}: {
  label: string;
  items: readonly { value: string; label: ReactNode; count?: number; disabled?: boolean }[];
  variant?: 'pills' | 'underline';
  size?: Size;
  className?: string;
}) {
  const tabs = useContext(Context)!;
  const roving = useRoving(true, ':disabled');
  const secondary = useRef(false);
  useLayoutEffect(() => {
    const list = roving.ref.current!;
    const shown = list.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
    const hidden = shown ? shown.right - list.getBoundingClientRect().right : 0;
    if (hidden > 0) list.scrollLeft += hidden;
  }, []);
  return (
    <div
      role="tablist"
      data-size={size}
      className={cn('tabs', `tabs-${variant}`, className)}
      aria-label={label}
      {...roving}
    >
      {items.map((item) => {
        const selected = item.value === tabs.value;
        const select = () => {
          if (!item.disabled) tabs.select(item.value);
        };
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            {...rovingItem}
            id={`${tabs.id}tab-${item.value}`}
            aria-selected={selected}
            aria-controls={selected ? `${tabs.id}panel-${item.value}` : undefined}
            aria-disabled={item.disabled || undefined}
            data-active={selected ? '' : undefined}
            data-disabled={item.disabled ? '' : undefined}
            className="tabs-tab"
            onPointerDown={(event) => {
              secondary.current = event.button !== 0;
            }}
            onPointerUp={() => {
              secondary.current = false;
            }}
            onFocus={() => {
              if (!secondary.current) select();
              secondary.current = false;
            }}
            onClick={select}
          >
            {item.label}
            {item.count !== undefined && <span className="tabs-count">{item.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
