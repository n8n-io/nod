import { useSyncExternalStore } from 'react';
import { sessionStore } from '../lib/session';
import { useWindowEvent } from './use-window-event';

export function useSession() {
  const state = useSyncExternalStore(sessionStore.subscribe, sessionStore.getSnapshot);
  useWindowEvent('focus', () => void sessionStore.refresh());
  return {
    ...state,
    refresh: sessionStore.refresh,
    update: async (...args: Parameters<typeof sessionStore.update>) => {
      const owner = sessionStore.getSnapshot().session?.user?.id;
      if (owner && args[0].usageData === false) {
        sessionStore.revokeUsageData(owner);
        window.dispatchEvent(
          new CustomEvent('nod:session-changed', {
            detail: { type: 'usage-data', owner, enabled: false },
          }),
        );
      }
      await sessionStore.update(...args);
      const accepted = sessionStore.getSnapshot().session;
      if (
        owner &&
        args[0].usageData === true &&
        accepted?.user?.id === owner &&
        accepted.settings?.usageData
      )
        window.dispatchEvent(
          new CustomEvent('nod:session-changed', {
            detail: { type: 'usage-data', owner, enabled: true },
          }),
        );
    },
  };
}
