import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { z } from 'zod';
import { workRoutes } from '../src/server/work-api.ts';
import {
  activeRun,
  modelSelectionInput,
  phoneOffer,
  schedule,
  scheduleHistory,
  scheduleObservation,
  scheduleRun,
  task,
  taskDetail,
} from '../src/shared/work-contracts.ts';

const output = fileURLToPath(new URL('../docs/public/openapi.json', import.meta.url));
const registry = z.registry<{ id: string }>();
function reference(name: string, schema: z.ZodType) {
  const id = registry.get(schema)?.id ?? name;
  if (!registry.has(schema)) registry.add(schema, { id });
  return { $ref: `#/components/schemas/${id}` };
}
for (const [name, schema] of Object.entries({
  Schedule: schedule,
  ScheduleRun: scheduleRun,
  ScheduleHistory: scheduleHistory,
  ScheduleObservation: scheduleObservation,
  ActiveScheduleRun: activeRun,
  ModelSelection: modelSelectionInput,
  PhoneOffer: phoneOffer,
  Task: task,
  TaskDetail: taskDetail,
}))
  reference(name, schema);

const error = reference(
  'Error',
  z.object({ error: z.string(), retryable: z.boolean().optional(), code: z.string().optional() }),
);
const json = (schema: { $ref: string }) => ({ 'application/json': { schema } });
const paths: Record<string, Record<string, unknown>> = {};
for (const [
  operationId,
  {
    method,
    url,
    schema: input,
    config: { openapi },
  },
] of Object.entries(workRoutes)) {
  const path = url.replace(/:(\w+)/g, '{$1}');
  const name = operationId[0]!.toUpperCase() + operationId.slice(1);
  const parameters = [];
  for (const [location, object] of [
    ['path', input.params],
    ['query', input.querystring],
  ] as const) {
    if (!object) continue;
    const fields = z.toJSONSchema(object, { io: 'input' });
    for (const [key, schema] of Object.entries(fields.properties ?? {}))
      parameters.push({
        name: key,
        in: location,
        required: location === 'path' || fields.required?.includes(key) === true,
        schema,
      });
  }
  (paths[path] ??= {})[method.toLowerCase()] = {
    operationId,
    summary: openapi.summary,
    tags: ['public'],
    ...(parameters.length ? { parameters } : {}),
    ...(input.body
      ? { requestBody: { required: true, content: json(reference(name + 'Body', input.body)) } }
      : {}),
    responses: {
      '200': {
        description: 'Success',
        content: json(reference(name + 'Result', openapi.response)),
      },
      default: {
        description: 'The request failed. See the HTTP status and error message.',
        content: json(error),
      },
    },
  };
}

const { schemas } = z.toJSONSchema(registry, {
  io: 'input',
  uri: (id) => `#/components/schemas/${id}`,
});
const document = {
  openapi: '3.1.1',
  info: {
    title: 'Nod self-hosted API',
    version: '1',
    description:
      'Manage schedules and read task and run history. Set the server URL to your Nod instance.',
  },
  security: [{ ownerToken: [] }],
  tags: [{ name: 'public', description: 'Self-hosted scripting endpoints' }],
  paths,
  components: {
    securitySchemes: {
      ownerToken: {
        type: 'http',
        scheme: 'bearer',
        description: 'The self-hosted server authentication token (NOD_AUTH_TOKEN).',
      },
    },
    schemas: Object.fromEntries(
      Object.entries(schemas).map(([name, { $schema, $id, ...schema }]) => [name, schema]),
    ),
  },
};
const content = await format(JSON.stringify(document), {
  ...(await resolveConfig(output)),
  filepath: output,
});
if (process.argv.includes('--check')) {
  if ((await readFile(output, 'utf8')).replaceAll('\r\n', '\n') !== content)
    throw new Error('Run pnpm generate:openapi to update docs/public/openapi.json.');
} else {
  await writeFile(output, content);
}
