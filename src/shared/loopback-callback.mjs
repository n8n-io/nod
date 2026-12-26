import { once } from 'node:events';
import { createServer } from 'node:http';

export function validLoopback(value) {
  if (typeof value !== 'string' || value.length > 500) return false;
  const url = URL.parse(value);
  return (
    !!url &&
    /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}(?:\/[\w./~-]*)?$/.test(value) &&
    Number(url.port) >= 1024 &&
    (url.href === value || url.href === value + '/')
  );
}

export async function listenForCallback(uri, state, callback, closed) {
  const address = new URL(uri);
  const server = createServer({ headersTimeout: 5000 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Connection', 'close');
    const url = URL.parse(request.url ?? '', address);
    if (
      !server.listening ||
      request.method !== 'GET' ||
      request.headers.host !== address.host ||
      !url ||
      url.origin !== address.origin ||
      url.pathname !== address.pathname ||
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.get('state') !== state ||
      !(url.searchParams.get('code') || url.searchParams.get('error'))
    ) {
      response.writeHead(400).end();
      return;
    }
    const destination = new URL(callback);
    destination.search = url.search;
    response.writeHead(303, { Location: destination.href }).end();
    stop();
  });
  server.listen({ host: '127.0.0.1', port: Number(address.port), exclusive: true });
  await once(server, 'listening');
  const timer = setTimeout(stop, 15 * 60_000);
  function stop() {
    if (!server.listening) return;
    clearTimeout(timer);
    server.close();
    closed();
  }
  return stop;
}
