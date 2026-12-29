import { useSyncExternalStore } from 'react';

const inactive = () => () => {};
const empty = () => undefined;

export function moduleHook<Module>(load: () => Promise<Module>) {
  let loaded: Module | null | undefined;
  let pending: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    pending ??= load()
      .then(
        (module) => {
          loaded = module;
        },
        () => {
          loaded = null;
        },
      )
      .then(() => {
        for (const notify of listeners) notify();
      });
    return () => listeners.delete(listener);
  };
  const snapshot = () => loaded;
  return (needed: boolean) =>
    useSyncExternalStore(needed ? subscribe : inactive, needed ? snapshot : empty, empty);
}

export function onDemand<Module>(load: () => Promise<Module>) {
  let loaded: Module | undefined;
  let pending: Promise<Module> | undefined;
  const start = () => {
    pending ??= load().then(
      (module) => (loaded = module),
      (cause) => {
        pending = undefined;
        throw cause;
      },
    );
    return pending;
  };
  return {
    load: () => void start().catch(() => {}),
    use<Result>(
      run: (module: Module) => Promise<Result>,
      failed: (cause: unknown) => Result,
    ): Promise<Result> {
      return loaded ? run(loaded) : start().then(run, failed);
    },
  };
}
