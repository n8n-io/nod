import appPages from './app-pages.json' with { type: 'json' };

export { appPages };

export const botIdOf = (path: string) =>
  /^\/bot\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(path)?.[1];

export function preparedWorkId(path: string) {
  return (
    /^\/prepared\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(
      path,
    )?.[1] ?? null
  );
}

export function appPagePath(path: string) {
  if (path === '/trust') return '/usage';
  if (path === '/memory') return '/settings/memory';
  if (preparedWorkId(path)) return path as `/prepared/${string}`;
  return Object.hasOwn(appPages, path) ? (path as keyof typeof appPages) : null;
}

export const appPageLinks = Object.entries(appPages)
  .map(([path, label]) => `[${label}](${path})`)
  .join(', ');

const appPageLabelKeys: Record<string, string> = {
  '/': 'nav:chat',
  '/tasks': 'nav:scheduled',
  '/apps': 'nav:apps',
  '/channels': 'nav:channels',
  '/usage': 'nav:usage',
  '/vault': 'nav:vault',
  '/artifacts': 'nav:artifacts',
  '/settings': 'common:settings',
  '/settings/notifications': 'settings:sections.notifications',
  '/settings/models': 'settings:sections.models',
  '/settings/voice': 'settings:sections.voice',
  '/settings/memory': 'settings:sections.memory',
  '/settings/computer-use': 'settings:sections.computer',
  '/settings/privacy': 'settings:sections.privacy',
};

export function appPageLabel(
  path: string,
  t: (key: string, params?: Record<string, unknown>) => string,
) {
  const key = appPageLabelKeys[path];
  if (!key) return Object.hasOwn(appPages, path) ? appPages[path as keyof typeof appPages] : 'Nod';
  if (path.startsWith('/settings/'))
    return t('common:appPages.settingsSection', {
      settings: t('common:settings'),
      section: t(key),
    });
  return t(key);
}

export function appPageUrl(path: NonNullable<ReturnType<typeof appPagePath>>) {
  return `https://nod.n8n.io/docs/open/#${path}`;
}
