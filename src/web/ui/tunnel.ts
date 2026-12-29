import { useLayoutEffect, useSyncExternalStore } from 'react';

export function createTunnel<Value>() {
  let current: Value | undefined;
  const listeners = new Set<() => void>();
  return {
    use: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => current,
      ),
    useSet(value: Value) {
      useLayoutEffect(() => {
        current = value;
        for (const listener of listeners) listener();
      });
    },
  };
}

export type Tunnel<Value> = ReturnType<typeof createTunnel<Value>>;
