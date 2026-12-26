import type { Computer, Workspace } from '../src/ports/computer.ts';
import type { ExecutionScope } from '../src/shared/execution.ts';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { WebSocketInit } from 'undici';

export function fakeExecution(threadId: string, turnId = randomUUID()): ExecutionScope {
  return { threadId, sessionId: threadId, turnId, runId: turnId, browserId: threadId };
}

export function fakeComputer(overrides: Partial<Computer> = {}): Computer {
  return {
    act: async () => ({ text: 'Fixture page', url: 'https://example.com' }),
    download: async () => ({
      bytes: Buffer.from('fixture'),
      name: 'fixture.txt',
      mimeType: 'text/plain',
    }),
    upload: async () => ({ text: 'Fixture page', url: 'https://example.com' }),
    control: async () => {},
    view: async function* () {},
    screenStatus: () => ({ state: 'unavailable' }),
    clear: async () => {},
    discard: async () => {},
    screenshot: async () => null,
    injectCredentials: async () => {},
    currentPage: async () => ({ origin: 'https://example.com', url: 'https://example.com' }),
    hold: async () => {},
    close: async () => {},
    fillCard: async () => {},
    cardDestinations: async () => ({ document: 'fixture', destinations: {} }),
    checkoutImage: async () => new Uint8Array(),
    dispose: async () => {},
    ...overrides,
  };
}

export function fakeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    open: () => ({
      path: '/fixture/workspace',
      instructions: 'Fixture workspace only.',
      exec: async () => ({ exitCode: 0 }),
    }),
    writeArtifact: async () => {},
    readArtifact: async () => new Uint8Array(),
    dispose: () => {},
    ...overrides,
  };
}

export const componentProcess = [
  '--import',
  'tsx',
  '--import',
  './scripts/css-imports.mjs',
  '--input-type=module',
];

export async function fakeRealtime(
  respond: (request: any, send: (event: object) => void, socket: Socket) => void,
) {
  const server = createServer();
  const sockets = new Set<Socket>();
  const connections: { url: string; authorization?: string }[] = [];
  const requests: any[] = [];
  let refused = false;
  server.on('upgrade', (request, socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    if (refused)
      return void socket.end(
        'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
      );
    connections.push({ url: request.url!, authorization: request.headers.authorization });
    const accept = createHash('sha1')
      .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const send = (event: object) => {
      const data = Buffer.from(JSON.stringify(event));
      const header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
      socket.write(Buffer.concat([header, data]));
    };
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const short = buffer[1]! & 0x7f;
        const offset = short === 126 ? 4 : 2;
        const length = short === 126 ? buffer.readUInt16BE(2) : short;
        if (buffer.length < offset + 4 + length) return;
        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length));
        for (let index = 0; index < length; index++) payload[index]! ^= mask[index % 4]!;
        const opcode = buffer[0]! & 0x0f;
        buffer = buffer.subarray(offset + 4 + length);
        if (opcode === 8) return void socket.end();
        const message = JSON.parse(payload.toString());
        requests.push(message);
        respond(message, send, socket);
      }
    });
    send({ type: 'session.created' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const hosts: string[] = [];
  const original = globalThis.WebSocket;
  globalThis.WebSocket = class extends original {
    constructor(url: string | URL, init?: string | string[] | WebSocketInit) {
      const target = new URL(url);
      hosts.push(target.origin);
      super(
        `ws://127.0.0.1:${port}${target.pathname}${target.search}`,
        init as unknown as string[],
      );
    }
  };
  return {
    connections,
    requests,
    hosts,
    sockets,
    refuse: (value = true) => {
      refused = value;
    },
    close: async () => {
      globalThis.WebSocket = original;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export function speakRealtime(_request: unknown, send: (event: object) => void) {
  const pcm = Buffer.alloc(48_000);
  for (let index = 0; index < 24_000; index++)
    pcm.writeInt16LE(Math.round(Math.sin(index / 12) * 12_000), index * 2);
  for (let at = 0; at < pcm.length; at += 9_601)
    send({
      type: 'response.output_audio.delta',
      delta: pcm.subarray(at, at + 9_601).toString('base64'),
    });
  send({
    type: 'response.done',
    response: {
      status: 'completed',
      usage: {
        input_tokens: 100,
        output_tokens: 30,
        output_token_details: { audio_tokens: 20, text_tokens: 10 },
      },
    },
  });
}
