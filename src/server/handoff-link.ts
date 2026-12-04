import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { loopbackHost } from '../shared/loopback.ts';

const linkMs = 60 * 60_000;
const secretInText = /\/handoff\/[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g;

export const withoutHandoffLinks = (text: string) => text.replace(secretInText, '/handoff/[link]');

export function requestCookie(request: FastifyRequest, name: string) {
  return request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function createHandoffLinks(options: {
  origin?: string;
  desktop: boolean;
  port: number;
  now?: () => number;
}) {
  const origin = options.origin ? new URL(options.origin) : undefined;
  if (options.desktop || origin?.protocol !== 'https:' || loopbackHost(origin.hostname))
    return undefined;
  const cookie = `nod-handoff-${options.port}-`;
  const now = options.now ?? Date.now;
  const links = new Map<
    string,
    { turnId: string; until: number; holder?: string; earlier: Set<string> }
  >();
  const guests = new WeakMap<FastifyRequest, string[]>();
  const live = () => {
    for (const [secret, link] of links) if (link.until <= now()) links.delete(secret);
    return [...links.values()];
  };
  const holds = (link: { holder?: string; earlier: Set<string> }, token: string) =>
    link.holder === token || link.earlier.has(token);
  function end(turnId: string) {
    for (const [secret, link] of links) if (link.turnId === turnId) links.delete(secret);
  }
  return {
    end,
    mint(turnId: string) {
      end(turnId);
      if (links.size >= 50) links.delete(links.keys().next().value!);
      const secret = randomBytes(32).toString('base64url');
      links.set(secret, { turnId, until: now() + linkMs, earlier: new Set() });
      return `${origin.origin}/handoff/${secret}`;
    },
    turn(secret: string) {
      live();
      return links.get(secret)?.turnId;
    },
    claim(secret: string) {
      live();
      const link = links.get(secret);
      if (!link) return undefined;
      if (link.holder) link.earlier.add(link.holder);
      if (link.earlier.size > 20) link.earlier.delete(link.earlier.values().next().value!);
      link.holder = randomBytes(32).toString('base64url');
      const seconds = Math.ceil((link.until - now()) / 1000);
      return `${cookie}${link.turnId}=${link.holder}; Path=/api/browser-handoff; Max-Age=${seconds}; HttpOnly; SameSite=Strict; Secure`;
    },
    admit(request: FastifyRequest) {
      const open = live();
      const tokens = (request.headers.cookie ?? '')
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part.startsWith(cookie))
        .map((part) => part.slice(part.indexOf('=') + 1))
        .filter((token) => open.some((link) => holds(link, token)));
      if (!tokens.length) return false;
      guests.set(request, tokens);
      return true;
    },
    guest(request: FastifyRequest) {
      return guests.has(request);
    },
    refusal(request: FastifyRequest, turnId: string) {
      const tokens = guests.get(request);
      if (!tokens) return undefined;
      const link = live().find((item) => item.turnId === turnId);
      const token = link && tokens.find((item) => holds(link, item));
      if (!link || !token) return 'ended' as const;
      return link.holder === token ? undefined : ('moved' as const);
    },
  };
}

export type HandoffLinks = NonNullable<ReturnType<typeof createHandoffLinks>>;
