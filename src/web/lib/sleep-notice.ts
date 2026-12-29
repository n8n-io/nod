import { useEffect, useSyncExternalStore } from 'react';

let due = false;
const listeners = new Set<() => void>();

function publish(value: boolean) {
  if (due === value) return;
  due = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const dismissSleepNotice = () => publish(false);

export function useSleepNotice(value: boolean) {
  useEffect(() => {
    publish(value);
    return dismissSleepNotice;
  }, [value]);
}

export function useSleepNoticeDue() {
  return useSyncExternalStore(
    subscribe,
    () => due,
    () => false,
  );
}
