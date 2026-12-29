import { useSyncExternalStore } from 'react';
import type { AppState } from '../../shared/contracts';
import { desktopSettingsAvailable } from '../lib/desktop-bridge';
import {
  browserNotificationChoice,
  browserNotificationsChanged,
} from '../lib/browser-notification-choice';
import { lazyPart } from './lazy-part';

const Delivery = lazyPart('browser notifications', () =>
  import('../hooks/use-browser-notifications').then(
    ({ useBrowserNotifications }) =>
      function Delivery({ ownerId, state }: { ownerId: string; state: AppState | null }) {
        useBrowserNotifications(ownerId, state);
        return null;
      },
  ),
);

function subscribe(listener: () => void) {
  window.addEventListener(browserNotificationsChanged, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(browserNotificationsChanged, listener);
    window.removeEventListener('storage', listener);
  };
}

export function BrowserNotifications(props: { ownerId: string; state: AppState | null }) {
  const enabled = useSyncExternalStore(
    subscribe,
    () => browserNotificationChoice(props.ownerId) === 'enabled',
  );
  return enabled && !desktopSettingsAvailable() && <Delivery {...props} />;
}
