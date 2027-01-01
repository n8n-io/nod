import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { messageTextLimit, messageTooLongError } from '../../shared/message-limits';
import { errorMessage } from './api';
import { type Bot, botIdOf, botPath, chatUnread } from './bots';
import { iosHost } from './ios-host';
import { navigate } from './navigation';

const pages = {
  tasks: '/tasks',
  agent: '/tasks',
  artifacts: '/artifacts',
  library: '/artifacts',
  apps: '/apps',
  channels: '/channels',
  settings: '/settings',
};
type Section = keyof typeof pages | 'chat' | 'search' | 'newAgent';
type Route = { section: Section; botId: string | null; scope?: 'chat' | 'all' };
type Request =
  | ({ action: 'show' } & Route)
  | { action: 'compose'; botId: string | null }
  | { action: 'send'; botId: string | null; id: string; text: string };
type AgentStatus = {
  marker: string;
  unread: boolean;
  owner?: boolean;
  working: boolean;
  preview?: string;
};
type Response =
  | { type: 'agents'; status: Record<string, AgentStatus> }
  | { type: 'ready' }
  | ({ type: 'navigate' } & Route)
  | { type: 'sent'; id: string; ok: boolean; error?: string }
  | { type: 'composer'; visible: boolean };
type Host = { postMessage(message: Response): void };
type Sender = {
  botId: string | null;
  send(text: string): Promise<{ sent: boolean; error?: string }>;
};

const host: Host | undefined = iosHost;

function destination({ section, botId }: Route) {
  return section === 'chat' || section === 'search' || section === 'newAgent'
    ? botId
      ? botPath(botId)
      : '/'
    : pages[section];
}

export function iosRequest(value: unknown): Request | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const request = value as Record<string, unknown>;
  const { action, botId, scope } = request;
  if (botId !== null && (typeof botId !== 'string' || botIdOf(botPath(botId)) !== botId))
    return null;
  if (scope !== undefined && scope !== 'chat' && scope !== 'all') return null;
  if (action === 'show') {
    const { section } = request;
    if (
      typeof section !== 'string' ||
      (!['chat', 'newAgent', 'search'].includes(section) && !Object.hasOwn(pages, section))
    )
      return null;
    return { action, section: section as Section, botId, scope: scope ?? 'chat' };
  }
  if (action === 'compose') return { action, botId };
  if (
    action === 'send' &&
    typeof request.id === 'string' &&
    request.id.length > 0 &&
    typeof request.text === 'string'
  )
    return { action, botId, id: request.id, text: request.text };
  return null;
}

export function iosRequestRoute(
  request: Exclude<Request, { action: 'send' }>,
  current: Route,
): Route & { compose: boolean } {
  const section = request.action === 'show' ? request.section : 'chat';
  const scope = request.action === 'show' ? (request.scope ?? 'chat') : 'chat';
  const global = (section === 'artifacts' || section === 'library') && scope === 'all';
  return {
    section,
    scope,
    botId: global ? current.botId : request.botId,
    compose: request.action === 'compose',
  };
}

export function iosNavigation(route: Route, path: string): Route {
  if (path === destination(route)) return route;
  const botId = botIdOf(path);
  if (path === '/' || botId) return { section: 'chat', botId: botId ?? null, scope: 'chat' };
  const section = (Object.keys(pages) as Array<keyof typeof pages>).find(
    (key) => pages[key] === path,
  );
  return section ? { section, botId: route.botId, scope: route.scope ?? 'chat' } : route;
}

async function submit({ id, botId, text }: Extract<Request, { action: 'send' }>, sender?: Sender) {
  try {
    if (
      !sender ||
      sender.botId !== botId ||
      location.pathname !== destination({ section: 'chat', botId })
    )
      throw new Error('Open this chat before sending a message.');
    if (!text.trim()) throw new Error('Enter a message to send.');
    if (text.length > messageTextLimit) throw new Error(messageTooLongError);
    const result = await sender.send(text);
    host?.postMessage({
      type: 'sent',
      id,
      ok: result.sent,
      ...(result.error && { error: result.error }),
    });
  } catch (error) {
    host?.postMessage({ type: 'sent', id, ok: false, error: errorMessage(error) });
  }
}

export function useIOSWorkspace(path: string, covered: boolean, ready: boolean) {
  const [route, setRoute] = useState<Route & { compose?: boolean }>({
    section: 'chat',
    botId: null,
  });
  const sender = useRef<Sender>(undefined);
  const announced = useRef(false);
  const receive = useEffectEvent((event: Event) => {
    const request = iosRequest((event as CustomEvent<unknown>).detail);
    if (!request) return;
    if (request.action === 'send') {
      void submit(request, route.section === 'chat' && !route.compose ? sender.current : undefined);
      return;
    }
    const next = iosRequestRoute(request, route);
    navigate(destination(next), () => setRoute(next));
  });
  useLayoutEffect(() => {
    if (!host || !ready) return;
    const listener = (event: Event) => receive(event);
    window.addEventListener('nod:ios', listener);
    if (!announced.current) {
      announced.current = true;
      host.postMessage({ type: 'ready' });
    }
    return () => window.removeEventListener('nod:ios', listener);
  }, [ready]);
  function report(next: Route) {
    setRoute(next);
    host?.postMessage({ type: 'navigate', ...next, scope: next.scope ?? 'chat' });
  }
  const current = covered ? '/settings' : path;
  useLayoutEffect(() => {
    if (!host || !announced.current || current === destination(route)) return;
    const next = iosNavigation(route, current);
    if (next !== route) report(next);
  }, [current]);
  if (!host) return null;
  return {
    route,
    sender,
    closeDialog() {
      if (location.pathname === destination(route)) report({ section: 'chat', botId: route.botId });
    },
    closeComposer() {
      setRoute((previous) => (previous === route ? { ...previous, compose: false } : previous));
    },
  };
}

export const IOSWorkspace = createContext<ReturnType<typeof useIOSWorkspace>>(null);

export function useIOSAgentStatus(
  bots: Bot[] | undefined,
  cursors: Record<string, string>,
  lastId: string | undefined,
  line: string,
  working: boolean,
  unread: boolean,
) {
  useEffect(() => {
    if (!host || !bots) return;
    const status: Record<string, AgentStatus> = {
      main: { marker: lastId ?? '', unread, working, preview: line.slice(0, 400) },
    };
    for (const bot of bots) {
      status[bot.id] = {
        marker: bot.lastMessage?.at ?? '',
        unread: chatUnread(bot, cursors),
        owner: bot.lastMessage?.from === 'owner',
        working: bot.status === 'working',
      };
    }
    host.postMessage({ type: 'agents', status });
  }, [bots, cursors, lastId, line, working, unread]);
}

export function useIOSChat(visible: boolean, botId: string | undefined, send: Sender['send']) {
  const ios = useContext(IOSWorkspace);
  useLayoutEffect(() => {
    if (!visible || !ios) return;
    ios.sender.current = { botId: botId ?? null, send };
    return () => {
      ios.sender.current = undefined;
    };
  });
}

export function useIOSComposer(active: boolean, hasContent: boolean) {
  const ios = useContext(IOSWorkspace);
  const enabled = active && ios?.route.section === 'chat';
  const visible = Boolean(enabled && (ios.route.compose || hasContent));
  useLayoutEffect(() => {
    if (!visible) return;
    host?.postMessage({ type: 'composer', visible: true });
    return () => host?.postMessage({ type: 'composer', visible: false });
  }, [visible]);
  return {
    hidden: Boolean(ios && !visible),
    done: enabled && ios.route.compose ? ios.closeComposer : undefined,
  };
}
