import { isIP } from 'node:net';

const privateNames = /\.(home\.arpa|internal|local)$/;

function privateNetworkHost(hostname: string) {
  const address = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (isIP(address) === 6) return /^f[cd][0-9a-f]{2}:/.test(address);
  return privateNames.test(address);
}

export function serverNetwork(environment: Record<string, string | undefined>) {
  const desktop = environment.NOD_DESKTOP === 'true';
  const port = Number(environment.PORT ?? 4310);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535)
    throw new Error('PORT must be an integer from 1 to 65535.');
  const host = environment.NOD_HOST ?? '127.0.0.1';
  if (host !== 'localhost' && !isIP(host))
    throw new Error('NOD_HOST must be an IP address or localhost.');
  const address =
    environment.NOD_PUBLIC_URL ?? `http://${desktop ? '127.0.0.1' : 'localhost'}:${port}`;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Error('NOD_PUBLIC_URL must be an HTTP or HTTPS origin.');
  }
  const local = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
  const privateHttp = environment.NOD_ALLOW_PRIVATE_HTTP === 'true';
  const withDefaultPort = `${url.protocol}//${url.hostname}:${url.protocol === 'https:' ? 443 : 80}`;
  const spellings = [url.origin, withDefaultPort].flatMap((origin) => [origin, `${origin}/`]);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !spellings.includes(address) ||
    (url.protocol !== 'https:' &&
      !local.has(url.hostname) &&
      !(privateHttp && privateNetworkHost(url.hostname)))
  )
    throw new Error(
      privateHttp
        ? 'NOD_PUBLIC_URL must be an HTTPS origin, or HTTP on localhost or a private network address.'
        : 'NOD_PUBLIC_URL must be an HTTPS origin, or HTTP on localhost. Set NOD_ALLOW_PRIVATE_HTTP=true to allow HTTP on a private network address.',
    );
  const authToken = desktop ? undefined : environment.NOD_AUTH_TOKEN;
  if (authToken !== undefined && !/^[A-Za-z0-9_-]{43,}$/.test(authToken))
    throw new Error(
      'NOD_AUTH_TOKEN must contain at least 43 letters, digits, underscores or hyphens.',
    );
  if (!desktop && (!local.has(host) || !local.has(url.hostname)) && !authToken)
    throw new Error('Set NOD_AUTH_TOKEN before making Nod available beyond localhost.');
  return {
    port,
    host,
    publicOrigin: url.origin,
    authToken,
    accessOrigin: environment.NOD_PUBLIC_URL !== undefined ? url.origin : undefined,
  };
}
