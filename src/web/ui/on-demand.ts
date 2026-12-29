import { useSyncExternalStore } from 'react';

export function onDemand<Module>(source: () => Promise<Module>) {
  let loaded: Module | undefined;
  let pending: Promise<Module> | undefined;
  const listeners = new Set<() => void>();
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }
  return {
    get: () => loaded,
    use: (wanted = true) =>
      useSyncExternalStore(
        subscribe,
        () => (wanted ? loaded : undefined),
        () => undefined,
      ),
    load: () =>
      (pending ??= source().then(
        (module) => {
          loaded = module;
          for (const listener of [...listeners]) listener();
          return module;
        },
        (cause: unknown) => {
          pending = undefined;
          throw cause;
        },
      )),
  };
}
