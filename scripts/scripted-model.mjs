#!/usr/bin/env node
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const modelId = 'scripted-model';
export const reply =
  'Scripted reply. This text is fixed and no model wrote it. Put the word "slowly" in a message to stretch the reply to about 20 seconds.';

const text = (content) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => part?.text ?? '').join('')
      : '';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function answer(body) {
  const said = (body.messages ?? []).map((message) => text(message.content));
  if (said.some((entry) => entry.includes('Return only {"ok":true}')))
    return { kind: 'check', content: '{"ok":true}', pause: 0 };
  if (body.response_format && body.response_format.type !== 'text')
    return { kind: 'json', content: '{}', pause: 0 };
  const slow = /\bslowly\b/i.test(said.at(-1) ?? '');
  return { kind: slow ? 'slow chat' : 'chat', content: reply, pause: slow ? 1000 : 20 };
}

async function complete(body, response) {
  const { kind, content, pause } = answer(body);
  const base = { id: 'chatcmpl-scripted', created: Math.floor(Date.now() / 1000), model: modelId };
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
  if (!body.stream) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        ...base,
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage,
      }),
    );
    return kind;
  }
  const chunk = (delta, finish = null) => ({
    ...base,
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const parts = [
    chunk({ role: 'assistant', content: '' }),
    ...(content.match(/[\s\S]{1,8}/g) ?? []).map((piece) => chunk({ content: piece })),
    chunk({}, 'stop'),
    { ...base, object: 'chat.completion.chunk', choices: [], usage },
  ];
  for (const part of parts) {
    if (response.destroyed) return kind + ', closed early';
    response.write('data: ' + JSON.stringify(part) + '\n\n');
    await wait(pause);
  }
  response.end('data: [DONE]\n\n');
  return kind;
}

export async function startScriptedModel({ port = 0, log = () => {} } = {}) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1');
    const route = request.method + ' ' + pathname;
    const send = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    try {
      if (request.method === 'GET' && /^\/(v1\/)?models$/.test(pathname)) {
        log(route);
        return send(200, { object: 'list', data: [{ id: modelId, object: 'model' }] });
      }
      if (request.method === 'POST' && /^\/(v1\/)?chat\/completions$/.test(pathname)) {
        const parts = [];
        for await (const part of request) parts.push(part);
        const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
        return log(route + ': ' + (await complete(body, response)));
      }
      log(route + ': 404');
      send(404, { error: { message: 'The scripted model has no ' + route + '.' } });
    } catch (error) {
      log(route + ': failed, ' + error.message);
      if (response.headersSent) response.end();
      else send(500, { error: { message: 'The scripted model failed: ' + error.message } });
    }
  });
  await new Promise((done, failed) => server.once('error', failed).listen(port, '127.0.0.1', done));
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/v1',
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(done);
      }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const model = await startScriptedModel({
    log: (line) => console.log('[scripted-model] ' + line),
  });
  console.log('[scripted-model] Server address ' + model.url + ', model ' + modelId);
}
