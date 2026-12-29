import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Toast as ToastPrimitive } from '@base-ui/react/toast';
import { onDemand } from './on-demand';
import { PopupFailure } from './popup';

const kit = onDemand(() => import('./toast-kit'));
export const loadToasts = () => void kit.load().catch(() => {});
type Item<Data extends object> = ToastPrimitive.Root.ToastObject<Data>;
type Options<Data extends object> = Parameters<
  ReturnType<typeof ToastPrimitive.createToastManager<Data>>['add']
>[0];

export function createToaster<Data extends object = object>() {
  const manager = ToastPrimitive.createToastManager<Data>();
  const listeners = new Set<() => void>();
  let waiting: Options<Data>[] = [];
  let ready = false;
  function hold(next: Options<Data>[]) {
    waiting = next;
    for (const listener of listeners) listener();
  }
  return {
    manager,
    waiting: () => waiting,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    add(options: Options<Data>) {
      if (ready) manager.add(options);
      else if (listeners.size) hold([...waiting, options]);
    },
    close() {
      hold([]);
      manager.close();
    },
    start() {
      ready = true;
      for (const options of waiting) manager.add(options);
      hold([]);
      return () => void (ready = false);
    },
  };
}

export function Toaster<Data extends object>({
  toaster,
  className,
  children,
}: {
  toaster: ReturnType<typeof createToaster<Data>>;
  className?: string;
  children(item: Item<Data>): ReactNode;
}) {
  const waiting = useSyncExternalStore(toaster.subscribe, toaster.waiting, toaster.waiting);
  const [mounted, setMounted] = useState(false);
  const [wanted, setWanted] = useState(false);
  const [failed, setFailed] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const loaded = kit.use(wanted);
  if (waiting.length && !wanted) setWanted(true);
  useLayoutEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!waiting.length || loaded) return;
    let current = true;
    kit.load().catch(() => current && setFailed(true));
    return () => void (current = false);
  }, [waiting, loaded]);
  return (
    mounted &&
    createPortal(
      <div ref={container} data-base-ui-portal="">
        {loaded ? (
          <loaded.Toaster
            manager={toaster.manager}
            container={container}
            className={className}
            onReady={toaster.start}
          >
            {(items) => items.map(children)}
          </loaded.Toaster>
        ) : (
          <>
            <div
              className={className}
              tabIndex={-1}
              role="region"
              aria-live="polite"
              aria-atomic={false}
              aria-relevant="additions text"
              aria-label="Notifications"
            />
            {failed &&
              waiting.map((item, index) => (
                <PopupFailure key={index} onDismiss={toaster.close}>
                  {item.description}
                </PopupFailure>
              ))}
          </>
        )}
      </div>,
      document.body,
    )
  );
}

function part<Name extends 'Root' | 'Description' | 'Close'>(name: Name) {
  return function Part(props: object) {
    const Loaded = kit.get()![name] as (props: object) => ReactNode;
    return <Loaded {...props} />;
  } as unknown as (typeof ToastPrimitive)[Name];
}

export const Toast = {
  Root: part('Root'),
  Description: part('Description'),
  Close: part('Close'),
};
