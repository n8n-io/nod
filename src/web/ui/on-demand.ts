import { useEffect, useSyncExternalStore } from 'react';
import { partFailed } from '../lib/api';

export function onDemand<Module>(source: () => Promise<Module>) {
  let loaded: Module | undefined;
  let pending: Promise<Module> | undefined;
  const listeners = new Set<() => void>();
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }
  const load = () =>
    (pending ??= source().then(
      (module) => {
        loaded = module;
        for (const listener of [...listeners]) listener();
        return module;
      },
      (cause: unknown) => {
        pending = undefined;
        partFailed(source, cause);
        throw cause;
      },
    ));
  return {
    load,
    get: () => loaded,
    use: (wanted = true) =>
      useSyncExternalStore(
        subscribe,
        () => (wanted ? loaded : undefined),
        () => undefined,
      ),
    run: <Result>(
      run: (module: Module) => Promise<Result>,
      failed: (cause: unknown) => Result,
    ): Promise<Result> => (loaded ? run(loaded) : load().then(run, failed)),
  };
}

export function moduleHook<Module>(source: () => Promise<Module>) {
  const part = onDemand<Module | null>(() => source().catch(() => null));
  return (needed: boolean) => {
    const module = part.use(needed);
    useEffect(() => {
      if (needed) void part.load();
    }, [needed]);
    return module;
  };
}
