import { useEffect, type RefObject } from 'react';

export function useAbortOnUnmount(request: RefObject<AbortController | null>) {
  useEffect(() => () => request.current?.abort(), [request]);
}
