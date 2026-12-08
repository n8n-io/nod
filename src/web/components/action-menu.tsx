import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { Menu } from '@base-ui/react/menu';
import { cn } from '../lib/utils';
import { useUnmountOnClose } from './unmount-on-close';

const InMenu = createContext(false);
const collisionAvoidance = { fallbackAxisSide: 'none' } as const;

function menuItems(element: HTMLElement) {
  return Array.from(
    element.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not(:disabled):not([aria-disabled="true"])',
    ),
  ).filter((item) => item.closest('[role="menu"]') === element && item.getClientRects().length);
}

function revealMenuItem(item: HTMLElement) {
  const menu = item.closest<HTMLElement>('[role="menu"]');
  if (!menu) return;
  const bounds = menu.getBoundingClientRect();
  const row = item.getBoundingClientRect();
  const top = bounds.top + menu.clientTop;
  const bottom = top + menu.clientHeight;
  if (row.top < top) menu.scrollTop -= top - row.top;
  else if (row.bottom > bottom) menu.scrollTop += row.bottom - bottom;
}

export function focusActionMenuItem(item: HTMLElement | null | undefined) {
  if (!item) return;
  item.focus({ preventScroll: true });
  revealMenuItem(item);
}

export function useActionMenuViewport(ref: Ref<HTMLDivElement> | undefined) {
  return useCallback(
    (node: HTMLDivElement | null) => {
      const cleanup = typeof ref === 'function' ? ref(node) : undefined;
      if (ref && typeof ref !== 'function') ref.current = node;
      if (!node) return;
      const observer =
        typeof ResizeObserver === 'undefined'
          ? null
          : new ResizeObserver(() => {
              const item = document.activeElement;
              if (item instanceof HTMLElement && item.closest('[role="menu"]') === node)
                revealMenuItem(item);
            });
      observer?.observe(node);
      return () => {
        observer?.disconnect();
        if (typeof cleanup === 'function') cleanup();
        else if (typeof ref === 'function') ref(null);
        else if (ref) ref.current = null;
      };
    },
    [ref],
  );
}

export function actionMenuTabTarget(
  trigger: HTMLElement | null | undefined,
  backward: boolean,
  menu: HTMLElement | null | undefined,
) {
  if (!trigger) return null;
  const scope = trigger.closest('[role="dialog"]') ?? document.body;
  const items = Array.from(
    scope.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,[tabindex]'),
  ).filter(
    (item) =>
      item.tabIndex >= 0 &&
      !item.matches(':disabled') &&
      !item.hasAttribute('data-base-ui-focus-guard') &&
      !item.closest('[hidden],[inert]') &&
      !menu?.contains(item) &&
      item.getClientRects().length > 0 &&
      getComputedStyle(item).visibility !== 'hidden',
  );
  const index = items.indexOf(trigger);
  return items[index + (backward ? -1 : 1)] ?? trigger;
}

export function useActionMenuNavigation(active = true) {
  const search = useRef({ text: '', time: 0 });
  useEffect(() => {
    search.current = { text: '', time: 0 };
  }, [active]);
  return (event: KeyboardEvent<HTMLElement>) => {
    if (
      !active ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.target instanceof Element &&
        event.target.closest('input,textarea,[contenteditable="true"]'))
    )
      return;
    const items = menuItems(event.currentTarget);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : event.key === 'ArrowDown'
            ? (index + 1) % items.length
            : event.key === 'ArrowUp'
              ? index < 0
                ? items.length - 1
                : (index - 1 + items.length) % items.length
              : -1;
    if (next >= 0) {
      event.preventDefault();
      focusActionMenuItem(items[next]);
      return;
    }
    if (event.key.length !== 1 || event.key === ' ') return;
    const now = performance.now();
    const text = `${now - search.current.time < 700 ? search.current.text : ''}${event.key}`;
    search.current = { text, time: now };
    const query = (new Set(text.toLocaleLowerCase()).size === 1 ? text[0] : text)
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLocaleLowerCase();
    const ordered = [...items.slice(index + 1), ...items.slice(0, index + 1)];
    const match = ordered.find((item) =>
      (
        item.dataset.textValue ??
        (item.textContent?.trim() || item.getAttribute('aria-label') || '')
      )
        .trim()
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase()
        .startsWith(query),
    );
    if (match) {
      event.preventDefault();
      focusActionMenuItem(match);
    }
  };
}

export function ActionMenuSurface({ className, onKeyDown, ref, ...props }: ComponentProps<'div'>) {
  const navigate = useActionMenuNavigation();
  const observe = useActionMenuViewport(ref);
  return (
    <div
      {...props}
      ref={observe}
      role="menu"
      className={cn('menu action-menu-surface', className)}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        navigate(event);
      }}
    />
  );
}

export function ActionMenuItem({
  className,
  checked,
  destructive,
  textValue,
  onClick,
  ...props
}: ComponentProps<'button'> & {
  checked?: boolean;
  destructive?: boolean;
  textValue?: string;
}) {
  const inMenu = useContext(InMenu);
  const item = {
    role: checked === undefined ? 'menuitem' : 'menuitemradio',
    'aria-checked': checked,
    'data-destructive': destructive || undefined,
    className: cn('action-menu-item', className),
  };
  if (inMenu) {
    const { disabled, ...rest } = props;
    return (
      <Menu.Item
        nativeButton
        disabled={disabled}
        label={textValue}
        closeOnClick={false}
        render={<button type="button" {...rest} {...item} onClick={onClick} />}
      />
    );
  }
  return (
    <button
      {...props}
      {...item}
      type="button"
      data-text-value={textValue}
      onClick={(event) => {
        if (
          props.disabled ||
          props['aria-disabled'] === true ||
          props['aria-disabled'] === 'true'
        ) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    />
  );
}

export function ActionMenu({
  label,
  trigger,
  children,
  open: controlledOpen,
  onOpenChange,
  disabled = false,
  align = 'end',
  side = 'bottom',
  matchTriggerWidth = false,
  className,
  contentClassName,
  finalFocus,
}: {
  label: string;
  trigger: ReactElement;
  children: ReactNode | ((close: () => void) => ReactNode);
  open?: boolean;
  onOpenChange?(open: boolean): void;
  disabled?: boolean;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  matchTriggerWidth?: boolean;
  className?: string;
  contentClassName?: string;
  finalFocus?(): boolean;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(true);
  const pendingFocus = useRef(false);
  const tabTarget = useRef<HTMLElement | null>(null);
  const actions = useUnmountOnClose(open);
  const changeOpen = (next: boolean) => {
    if (next && disabled) return;
    if (controlledOpen === undefined) setLocalOpen(next);
    onOpenChange?.(next);
  };
  useEffect(() => {
    if (disabled && open) changeOpen(false);
    if (!disabled && pendingFocus.current) {
      pendingFocus.current = false;
      if (document.activeElement === document.body)
        triggerRef.current?.focus({ preventScroll: true });
    }
  }, [disabled, open]);
  useEffect(() => {
    if (!open) return;
    const blur = () => {
      returnFocus.current = false;
      changeOpen(false);
    };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [open]);
  return (
    <Menu.Root
      open={open}
      modal={false}
      disabled={disabled}
      actionsRef={actions}
      onOpenChange={(next, details) => {
        if (next) {
          returnFocus.current = true;
          tabTarget.current = null;
        } else if (['outside-press', 'focus-out'].includes(details.reason))
          returnFocus.current = false;
        changeOpen(next);
        if (!next) actions.current?.unmount();
      }}
      onOpenChangeComplete={(next) => {
        if (next)
          focusActionMenuItem(
            content.current?.querySelector<HTMLElement>(
              '[aria-checked="true"]:not([aria-disabled="true"])',
            ),
          );
      }}
    >
      <span
        className={cn('action-menu-root', className)}
        data-match-trigger={matchTriggerWidth || undefined}
      >
        <Menu.Trigger render={trigger} ref={triggerRef} aria-label={label} />
      </span>
      <Menu.Portal>
        <Menu.Positioner
          className="action-menu-positioner"
          align={align}
          side={side}
          sideOffset={8}
          collisionPadding={12}
          collisionAvoidance={collisionAvoidance}
        >
          <Menu.Popup
            ref={content}
            aria-label={label}
            className={cn('menu action-menu-surface', contentClassName)}
            data-match-trigger={matchTriggerWidth || undefined}
            finalFocus={() => {
              if (finalFocus?.() === false || !returnFocus.current) return false;
              const target = tabTarget.current;
              if (target?.isConnected) return target;
              if (!triggerRef.current?.disabled) return triggerRef.current ?? false;
              pendingFocus.current = true;
              return false;
            }}
            onKeyDownCapture={(event) => {
              if (
                event.key !== 'Tab' ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              tabTarget.current = actionMenuTabTarget(
                triggerRef.current,
                event.shiftKey,
                content.current,
              );
              changeOpen(false);
            }}
          >
            <InMenu.Provider value>
              {typeof children === 'function' ? children(() => changeOpen(false)) : children}
            </InMenu.Provider>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
