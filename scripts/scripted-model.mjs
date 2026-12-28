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
const trigger = /\bremind\b/i;
const schedule = {
  action: 'schedule_create',
  args: {
    title: 'Scripted reminder',
    prompt: 'Remind the owner. The scripted model made this schedule.',
    timeZone: 'UTC',
    kind: 'recurring',
    cron: '0 9 * * 1-5',
  },
};
const parse = (value) => {
  try {
    return JSON.parse(value.slice(value.indexOf('{'), value.lastIndexOf('}') + 1));
  } catch {
    return undefined;
  }
};

function trust(body, said) {
  if (
    !said.some((entry) => entry.includes('You decide whether an AI assistant may run one action'))
  )
    return undefined;
  const input = said.map(parse).findLast((entry) => entry?.action);
  const words = (input?.userMessages ?? []).findLast(
    (message) => message.canAuthorize !== false && trigger.test(message.text ?? ''),
  );
  const run = input?.action?.name === 'NOD_schedule_create' && Boolean(words?.source);
  const rule = body.response_format?.json_schema?.schema?.properties?.rule ? { rule: false } : {};
  return JSON.stringify({ run, source: run ? words.source : null, ...rule });
}

function toolCall(body) {
  const messages = body.messages ?? [];
  const turn = messages.slice(
    messages.findLastIndex((message) => message.role === 'assistant' && !message.tool_calls) + 1,
  );
  if (!turn.some((message) => message.role === 'user' && trigger.test(text(message.content))))
    return undefined;
  const called = turn
    .flatMap((message) => message.tool_calls ?? [])
    .map((call) => call.function?.name);
  const tools = (body.tools ?? []).map((tool) => tool.function ?? tool);
  if (called.includes('nod')) return undefined;
  if (tools.some((tool) => tool.name === 'nod')) return { name: 'nod', arguments: schedule };
  const search = tools.find((tool) => tool.name === 'nod_tool_search');
  if (!search || called.includes('nod_tool_search')) return undefined;
  const key = Object.keys(search.parameters?.properties ?? {})[0] ?? 'query';
  return { name: 'nod_tool_search', arguments: { [key]: 'nod schedule_create' } };
}

function answer(body) {
  const said = (body.messages ?? []).map((message) => text(message.content));
  if (said.some((entry) => entry.includes('Return only {"ok":true}')))
    return { kind: 'check', content: '{"ok":true}', pause: 0 };
  const verdict = trust(body, said);
  if (verdict) return { kind: 'trust ' + verdict, content: verdict, pause: 0 };
  if (body.response_format && body.response_format.type !== 'text')
    return { kind: 'json', content: '{}', pause: 0 };
  const call = toolCall(body);
  if (call) return { kind: 'tool ' + call.name, content: '', call, pause: 20 };
  const slow = /\bslowly\b/i.test(said.at(-1) ?? '');
  return { kind: slow ? 'slow chat' : 'chat', content: reply, pause: slow ? 1000 : 20 };
}

async function complete(body, response) {
  const { kind, content, pause, call } = answer(body);
  const calls = call && [
    {
      index: 0,
      id: 'call_scripted_' + Date.now(),
      type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    },
  ];
  const finish = calls ? 'tool_calls' : 'stop';
  const base = { id: 'chatcmpl-scripted', created: Math.floor(Date.now() / 1000), model: modelId };
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
  if (!body.stream) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        ...base,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content, ...(calls ? { tool_calls: calls } : {}) },
            finish_reason: finish,
          },
        ],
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
    ...(calls
      ? [chunk({ tool_calls: calls })]
      : (content.match(/[\s\S]{1,8}/g) ?? []).map((piece) => chunk({ content: piece }))),
    chunk({}, finish),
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
