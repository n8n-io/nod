import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { checkedResponse, errorMessage, type ResponseSchema } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';

function checkPageData<T>(path: string, schema: ResponseSchema<T> | undefined, value: T | null) {
  if (!schema || value === null) return null;
  try {
    return { data: checkedResponse(`GET ${path}`, schema, value) };
  } catch (cause) {
    return { data: null, error: errorMessage(cause) };
  }
}

export function usePageData<T>(path: string, schema?: ResponseSchema<T>) {
  const subscribe = useCallback(
    (listener: () => void) => pageDataCache.subscribe(path, listener),
    [path],
  );
  const snapshot = useCallback(() => pageDataCache.getSnapshot<T>(path), [path]);
  const data = useSyncExternalStore(subscribe, snapshot, snapshot);
  const checked = useMemo(() => checkPageData(path, schema, data.data), [path, schema, data.data]);
  const refresh = useCallback(() => pageDataCache.refresh(path, true), [path]);
  const update = useCallback(
    (change: (current: T | null) => T | null) => pageDataCache.update(path, change),
    [path],
  );
  return { ...data, ...checked, refresh, update };
}

export function prefetchPageData(paths: string[]) {
  for (const path of paths) void pageDataCache.refresh(path);
}
