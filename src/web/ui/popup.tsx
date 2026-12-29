import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
  type TouchEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { errorMessage, isMissingFile } from '../lib/api';
import { onDemand } from './on-demand';
import { isHandler, mergeProps, mergeRefs, renderControl, type Props } from './props';
import './popup.css';

type Render = ReactElement | ((props: Props, state: { open: boolean }) => ReactElement);
type Parts = Record<string, ComponentType<Props>>;

interface Shell {
  root: Props;
  parts?: Parts;
  handle?: { close?(): void };
  failure?: Error;
  openAtMount: boolean;
  filled: { current: boolean };
  engage(wanted?: Hold): void;
  dismiss(reason?: string): void;
}

interface Kind {
  tag: string;
  names?: Partial<Record<'Root' | 'Trigger' | 'createHandle', string>>;
  opens?: 'press' | 'hover' | 'context';
  arrows?: boolean;
  idle(options: Props, root: Props): Props;
  placeholder?(root: Props): ReactNode;
}

const hoverEvents = ['onPointerEnter', 'onMouseMove'];
const heldEvents = [
  ...hoverEvents,
  'onFocus',
  'onPointerDown',
  'onMouseDown',
  'onClick',
  'onKeyDown',
  'onContextMenu',
  'onTouchStart',
  'onTouchMove',
  'onTouchEnd',
  'onTouchCancel',
];
const rootOnly = new Set([
  'payload',
  'delay',
  'closeDelay',
  'closeOnClick',
  'nativeButton',
  'openOnHover',
]);

interface Waiting {
  element?: Element | null;
  cancel(): void;
}

class Hold {
  element: Element | null = null;
  events: [string, SyntheticEvent][] | null = [];
  live: Props = {};
  show: (props: Props) => void = () => {};
  press?: { x: number; y: number; timer: ReturnType<typeof setTimeout>; held?: boolean };
  shell!: Shell;
  off = false;
  detach?: () => void;

  constructor(readonly kind: Kind) {}

  attach = (element: Element | null) => {
    this.element = element;
    this.connect();
  };

  connect() {
    this.detach?.();
    this.detach = this.element ? mergeRefs(this.live.ref as Ref<Element>)(this.element) : undefined;
  }

  call(name: string, event: SyntheticEvent) {
    (this.live[name] as ((event: SyntheticEvent) => void) | undefined)?.(event);
  }

  cancel() {
    if (this.events) this.events = [];
  }

  accept(name: string, event: SyntheticEvent) {
    const { events, press, shell } = this;
    if (events && (shell.root.disabled || this.off)) return;
    if (this.kind.opens === 'context') {
      if (name.startsWith('onTouch')) this.touch(name, event as TouchEvent);
      else if (press && name === 'onContextMenu') {
        clearTimeout(press.timer);
        press.held = true;
      }
    }
    const wanted = this.receive(name, event);
    if (wanted !== undefined) shell.engage(wanted ? this : undefined);
  }

  touch(name: string, event: TouchEvent) {
    const { press } = this;
    const [touch, another] = Array.from(event.touches);
    const { clientX: x = 0, clientY: y = 0 } = touch ?? {};
    if (press && name === 'onTouchEnd' && press.held) event.preventDefault();
    if (
      press &&
      name === 'onTouchMove' &&
      Math.max(Math.abs(x - press.x), Math.abs(y - press.y)) <= 10
    )
      return;
    clearTimeout(press?.timer);
    this.press = undefined;
    if (name !== 'onTouchStart' || another || !this.events) return;
    event.stopPropagation();
    const opening = Object.create(event, {
      currentTarget: { value: event.currentTarget },
      clientX: { value: x },
      clientY: { value: y },
      preventDefault: { value() {} },
    }) as SyntheticEvent;
    const timer = setTimeout(() => {
      if (this.shell.root.disabled) this.press = undefined;
      else this.accept('onContextMenu', opening);
    }, 500);
    this.press = { x, y, timer };
  }

  receive(name: string, event: SyntheticEvent) {
    const { kind } = this;
    const { key, shiftKey, detail, pointerType } = event as SyntheticEvent & {
      key?: string;
      shiftKey?: boolean;
      detail?: number;
      pointerType?: string;
    };
    if (!this.events) {
      const guard = name === 'onKeyDown' && key === 'Tab' && this.element?.nextElementSibling;
      if (guard && guard.hasAttribute('data-base-ui-focus-guard')) {
        event.preventDefault();
        ((shiftKey ? guard : guard.nextElementSibling) as HTMLElement).focus();
      } else this.call(name, event);
      return;
    }
    const hover = hoverEvents.includes(name);
    if (kind.opens === 'context' && name !== 'onContextMenu')
      return name === 'onTouchStart' ? false : undefined;
    if (kind.opens === 'hover') {
      if (!hover && name !== 'onFocus') this.events = [];
      if (
        name === 'onPointerEnter'
          ? pointerType === 'touch'
          : name === 'onFocus'
            ? !(event.target as Element).matches(':focus-visible')
            : name !== 'onMouseMove' || !this.events.length
      )
        return;
    }
    const arrow = kind.arrows && (key === 'ArrowDown' || key === 'ArrowUp');
    if (arrow || name === 'onContextMenu') event.preventDefault();
    if (name === 'onContextMenu') event.stopPropagation();
    if (hover) this.events = this.events.filter(([held]) => held !== name);
    else if (
      name === 'onPointerDown' ||
      name === 'onContextMenu' ||
      (name === 'onClick' && !detail)
    )
      this.events = this.events.filter(([held]) => hoverEvents.includes(held));
    const click = this.events.findIndex(([held]) => name === 'onFocus' && held === 'onClick');
    this.events.splice(click < 0 ? this.events.length : click, 0, [
      name,
      Object.create(event, { currentTarget: { value: event.currentTarget } }) as SyntheticEvent,
    ]);
    return !!arrow || name === 'onClick' || name === 'onContextMenu';
  }

  replay = async () => {
    try {
      for (let held = this.events?.shift(); held; held = this.events?.shift()) {
        const [name, event] = held;
        if (!this.element) continue;
        if (hoverEvents.includes(name) && !this.element.matches(':hover')) continue;
        if (
          (name === 'onFocus' || name === 'onKeyDown') &&
          !this.element.contains(document.activeElement)
        )
          continue;
        const { clientX, clientY, detail } = event.nativeEvent as MouseEvent;
        if (name === 'onClick' && detail)
          document.dispatchEvent(new MouseEvent('mouseup', { clientX, clientY }));
        flushSync(() => this.call(name, event));
        if (name === 'onPointerEnter')
          this.element.dispatchEvent(new MouseEvent('mouseenter', { clientX, clientY }));
        if (name === 'onFocus') await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally {
      this.events = null;
      if (waiting === this) waiting = undefined;
    }
  };
}

let waiting: Waiting | undefined;
function giveUp(event: Event) {
  if (!waiting) return;
  const { element } = waiting;
  if (event instanceof KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (element !== null) event.stopPropagation();
  } else if (element === undefined || element?.contains(event.target as Node)) return;
  waiting.cancel();
  waiting = undefined;
}
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', giveUp, true);
  document.addEventListener('keydown', giveUp, true);
}

function Shown({
  hold,
  render,
  attributes,
  handlers,
  userRef,
  children,
}: {
  hold: Hold;
  render?: Render;
  attributes: Props;
  handlers: Props;
  userRef?: Ref<Element>;
  children?: ReactNode;
}) {
  const [live, show] = useState<Props>();
  hold.show = show;
  const elementRef =
    typeof render === 'object' ? (render.props as { ref?: Ref<Element> }).ref : undefined;
  const ref = useMemo(
    () => mergeRefs<Element>(hold.attach, elementRef, userRef),
    [hold, elementRef, userRef],
  );
  const held = Object.fromEntries(
    heldEvents.map((name) => [name, (event: SyntheticEvent) => hold.accept(name, event)]),
  );
  const props = mergeProps({ ...(live ?? attributes), ...held }, handlers);
  if (children !== undefined) props.children = children;
  if (typeof render === 'function')
    return render({ ...props, ref }, { open: !!live && 'data-popup-open' in live });
  return renderControl(render, hold.kind.tag, { ...props, ref });
}

function Relay({ hold, shell, options }: { hold: Hold; shell: Shell; options: Props }) {
  const { Trigger } = shell.parts!;
  useEffect(() => {
    if (!shell.filled.current) throw new Error('Keep the popup content mounted inside its root.');
    const timer = setTimeout(hold.replay, 0);
    return () => clearTimeout(timer);
  }, [hold]);
  return (
    <Trigger
      {...options}
      handle={shell.handle}
      render={(live: Props) => <Publish hold={hold} live={live} />}
    />
  );
}

function Publish({ hold, live }: { hold: Hold; live: Props }) {
  useLayoutEffect(() => {
    const moved = hold.live.ref !== live.ref;
    hold.live = live;
    if (moved) hold.connect();
    hold.show(live);
  }, [hold, live]);
  return null;
}

function Opened({ shell, children, ...portal }: { shell: Shell; children?: unknown }) {
  const { root, handle, openAtMount } = shell;
  const { Root, Portal } = shell.parts!;
  const [armed, arm] = useState(openAtMount);
  useLayoutEffect(() => arm(true), []);
  return (
    <Root {...root} {...('open' in root && { open: root.open && armed })} handle={handle}>
      {({ payload }: { payload?: unknown }) => (
        <Portal {...portal}>
          {typeof children === 'function'
            ? payload === undefined
              ? null
              : children(payload)
            : children}
        </Portal>
      )}
    </Root>
  );
}

export function PopupFailure({
  cause,
  onDismiss,
  children,
}: {
  cause?: Error;
  onDismiss(): void;
  children: ReactNode;
}) {
  return (
    <div className="popup-failure" role="alert">
      <span>{children}</span>
      {isMissingFile(cause) && (
        <button type="button" onClick={() => location.reload()}>
          Reload Nod
        </button>
      )}
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

export function popups<Kit extends object>(source: () => Promise<Kit>) {
  const kit = onDemand(source);
  const Context = createContext<Shell | null>(null);

  function part<Component>(name: string) {
    return function Part(props: Props) {
      const Loaded = (kit.get() as Parts)[name];
      return <Loaded {...props} />;
    } as Component;
  }

  function define(kind: Kind) {
    const names = { Root: 'Root', Trigger: 'Trigger', createHandle: 'createHandle', ...kind.names };

    function Root({ children, ...root }: Props & { children?: ReactNode }) {
      const [engaged, setEngaged] = useState(false);
      const [failure, setFailure] = useState<Error>();
      const filled = useRef(false);
      const [openAtMount] = useState(!!root.open);
      const [asked] = useState<{ current?: Hold; dismiss?: Shell['dismiss'] }>({});
      const open = !!(root.open || root.defaultOpen);
      if (open && !engaged && !failure) setEngaged(true);
      const loaded = kit.use(engaged);
      const parts = useMemo(() => {
        const all = loaded as Parts | undefined;
        return all && { Root: all[names.Root], Trigger: all[names.Trigger], Portal: all.Portal };
      }, [loaded]);
      const handle = useMemo(
        () => (loaded as Record<string, () => object> | undefined)?.[names.createHandle](),
        [loaded],
      );
      useEffect(() => {
        if (!engaged || loaded) return;
        let current = true;
        const opening: Waiting = { cancel: () => asked.dismiss!('escape-key') };
        if (open) waiting = opening;
        const settle = () => {
          current = false;
          if (waiting === opening) waiting = undefined;
        };
        kit.load().catch((cause: unknown) => {
          if (!current) return;
          settle();
          const { current: hold } = asked;
          setEngaged(false);
          if (open || hold?.events?.length)
            setFailure(cause instanceof Error ? cause : new Error(String(cause)));
          hold?.cancel();
          if (waiting === hold) waiting = undefined;
          asked.current = undefined;
        });
        return settle;
      }, [engaged, loaded, open]);
      useEffect(() => (open ? () => setFailure(undefined) : undefined), [open]);
      const shell: Shell = {
        root,
        parts,
        handle,
        failure,
        openAtMount,
        filled,
        engage(wanted) {
          if (wanted) asked.current = waiting = wanted;
          setFailure(undefined);
          setEngaged(true);
        },
        dismiss(reason = 'none') {
          setFailure(undefined);
          (root.onOpenChange as ((open: boolean, details: object) => void) | undefined)?.(false, {
            reason,
          });
        },
      };
      asked.dismiss = shell.dismiss;
      return <Context value={shell}>{children}</Context>;
    }

    function Trigger({
      render,
      children,
      ref,
      ...props
    }: Props & { render?: Render; children?: ReactNode; ref?: Ref<Element> }) {
      const shell = useContext(Context)!;
      const [hold] = useState(() => new Hold(kind));
      hold.shell = shell;
      const disabled = !!shell.root.disabled;
      const [off, setOff] = useState(disabled);
      useLayoutEffect(() => setOff(disabled), [disabled]);
      hold.off = off;
      const options: Props = { id: useId() };
      const handlers: Props = {};
      const attributes: Props = {};
      for (const [name, value] of Object.entries(props)) {
        if (value === undefined) continue;
        if (isHandler(name)) handlers[name] = value;
        else {
          options[name] = value;
          if (!rootOnly.has(name)) attributes[name] = value;
        }
      }
      return (
        <>
          <Shown
            hold={hold}
            render={render}
            attributes={mergeProps({ id: options.id, ...kind.idle(props, shell.root) }, attributes)}
            handlers={handlers}
            userRef={ref}
          >
            {children}
          </Shown>
          {shell.handle && <Relay hold={hold} shell={shell} options={options} />}
        </>
      );
    }

    function Portal(portal: Props) {
      const shell = useContext(Context)!;
      useLayoutEffect(() => {
        shell.filled.current = true;
        return () => void (shell.filled.current = false);
      }, []);
      if (shell.failure)
        return createPortal(
          <PopupFailure cause={shell.failure} onDismiss={() => shell.dismiss()}>
            Nod could not open this. {errorMessage(shell.failure)}
          </PopupFailure>,
          document.body,
        );
      return shell.handle ? <Opened {...portal} shell={shell} /> : kind.placeholder?.(shell.root);
    }

    return { Root, Trigger, Portal };
  }

  return {
    load: kit.load,
    part,
    define,
    useShell: () => useContext(Context),
    useReady: () => !!kit.use(),
  };
}
