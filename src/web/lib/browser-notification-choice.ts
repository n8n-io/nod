export const browserNotificationsChanged = 'nod:browser-notifications';
export const browserNotificationKey = (ownerId: string) => `nod.browser-notifications.${ownerId}`;

export function browserNotificationChoice(ownerId: string) {
  try {
    return window.localStorage.getItem(browserNotificationKey(ownerId));
  } catch {
    return null;
  }
}
