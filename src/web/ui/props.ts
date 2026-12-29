import {
  cloneElement,
  createElement,
  type CSSProperties,
  type ReactElement,
  type Ref,
  type SyntheticEvent,
} from 'react';

export type Props = Record<string, unknown>;
type Handler = (event: SyntheticEvent) => void;
export type PreventableEvent = SyntheticEvent & {
  preventBaseUIHandler?(): void;
  baseUIHandlerPrevented?: boolean;
};

export const hiddenInput: CSSProperties = {
  clipPath: 'inset(50%)',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  border: 0,
  padding: 0,
  width: 0,
  height: 0,
  margin: 0,
  position: 'fixed',
  top: 0,
  left: 0,
};

export const showInvalid = ({ currentTarget: { style } }: SyntheticEvent<HTMLInputElement>) => {
  style.width = style.height = '1px';
};

export const isHandler = (name: string) => /^on[A-Z]/.test(name);

export function mergeRefs<Target>(...refs: (Ref<Target> | undefined)[]) {
  return (element: Target | null) => {
    const releases = refs.map((ref) => {
      if (typeof ref === 'function') return ref(element) ?? (() => ref(null));
      if (ref) ref.current = element;
      return ref && (() => void (ref.current = null));
    });
    return () => releases.forEach((release) => release?.());
  };
}

export function mergeProps(props: Props, over: object): Props {
  const merged = { ...props };
  for (const [name, value] of Object.entries(over)) {
    const own = props[name];
    if (own && isHandler(name))
      merged[name] = value
        ? (event: PreventableEvent) => {
            event.preventBaseUIHandler = () => {
              event.baseUIHandlerPrevented = true;
            };
            (value as Handler)(event);
            if (!event.baseUIHandlerPrevented) (own as Handler)(event);
          }
        : own;
    else if (own && name === 'className') merged[name] = value ? `${value} ${own}` : own;
    else if (own && name === 'ref')
      merged[name] = mergeRefs(own as Ref<Element>, value as Ref<Element>);
    else if (own && name === 'style') merged[name] = { ...own, ...(value as CSSProperties) };
    else merged[name] = value;
  }
  return merged;
}

export function renderControl(render: ReactElement | undefined, tag: string, props: Props) {
  return render
    ? cloneElement(render, mergeProps(props, render.props as Props))
    : createElement(tag, props);
}

if (typeof document !== 'undefined')
  document.addEventListener(
    'pointerdown',
    (event) => {
      const disabled = 'button[data-disabled],[role="checkbox"][data-disabled]';
      if (event.target instanceof Element && event.target.closest(disabled)) event.preventDefault();
    },
    true,
  );
