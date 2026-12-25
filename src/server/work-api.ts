import { z } from 'zod';
import type { FastifySchemaCompiler } from 'fastify';
import {
  activeRun,
  modelSelectionInput,
  phoneOffer,
  schedule,
  scheduleHistory,
  task,
  taskDetail,
} from '../shared/work-contracts.ts';

export const timingSchema = z.object({
  kind: z.enum(['once', 'recurring']).default('recurring'),
  cron: z.string().trim().min(1).nullable().optional(),
  runAt: z.iso.datetime({ offset: true }).nullable().optional(),
  timeZone: z.string().trim().min(1),
});
const observationFields = {
  sourceUrl: z.url({ protocol: /^https?$/ }).meta({ pattern: '^[Hh][Tt][Tt][Pp][Ss]?:' }),
  summary: z.string().trim().min(1),
};
const verifiedObservationSchema = z
  .object({
    status: z.literal('verified'),
    ...observationFields,
    value: z.string().trim().min(1),
  })
  .strict();
export const observationSchema = z.discriminatedUnion('status', [
  verifiedObservationSchema,
  z.object({ status: z.literal('unavailable'), ...observationFields, value: z.null() }).strict(),
]);
const watchSchema = z.array(z.uuid()).min(1).max(10);
export const createSchema = timingSchema
  .extend({
    title: z.string().trim().min(1),
    prompt: z.string().trim().min(1),
    botId: z.uuid().optional(),
    baselineObservation: verifiedObservationSchema.optional(),
    watch: watchSchema.optional(),
    model: modelSelectionInput.optional(),
  })
  .strict()
  .describe(
    'A recurring schedule needs a five-field cron and no runAt. A one-time schedule needs kind "once", a future runAt with an offset, and no cron or watched accounts. Use an IANA time zone.',
  );
export const updateSchema = createSchema
  .omit({ kind: true, watch: true, model: true, botId: true })
  .partial()
  .extend({
    kind: z.enum(['once', 'recurring']).optional(),
    enabled: z.boolean().optional(),
    watch: watchSchema.nullable().optional(),
  })
  .strict();
export const historySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(500).optional(),
    scheduleId: z.uuid().optional(),
  })
  .strict();

const id = z.object({ id: z.uuid() });
const ok = z.object({ ok: z.literal(true) });

interface Operation {
  summary: string;
  response: z.ZodType;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    openapi?: Operation;
  }
}

const validate: FastifySchemaCompiler<unknown> = ({ schema }) => {
  if (!(schema instanceof z.ZodType)) throw new TypeError('Expected a Zod request schema.');
  return (data) => {
    const result = schema.safeParse(data);
    return result.success ? { value: result.data } : { error: result.error };
  };
};

function route(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  summary: string,
  response: z.ZodType,
  schema: { body?: z.ZodType; params?: z.ZodObject; querystring?: z.ZodObject } = {},
) {
  return {
    method,
    url,
    schema,
    validatorCompiler: validate,
    config: { openapi: { summary, response } },
  };
}

export const patchSchedule = updateSchema.extend({
  expectedRevision: z.number().int().nonnegative().optional(),
});
export const previewSchedule = updateSchema.pick({ cron: true, runAt: true, timeZone: true });
export const scheduleModel = z.object({ model: modelSelectionInput.nullable() }).strict();
export const runSchedule = z
  .object({ requestId: z.uuid(), expectedRevision: z.number().int().nonnegative() })
  .strict();
export const workRoutes = {
  listSchedules: route('GET', '/api/schedules', 'List schedules', z.array(schedule)),
  createSchedule: route(
    'POST',
    '/api/schedules',
    'Create a schedule',
    schedule.extend({ phoneOffer: phoneOffer.optional() }),
    { body: createSchema },
  ),
  updateSchedule: route('PATCH', '/api/schedules/:id', 'Update a schedule', schedule, {
    params: id,
    body: patchSchedule,
  }),
  deleteSchedule: route('DELETE', '/api/schedules/:id', 'Delete a schedule', ok, { params: id }),
  previewSchedule: route(
    'POST',
    '/api/schedules/:id/preview',
    'Preview the next run time',
    z.object({ nextRun: z.iso.datetime().nullable() }),
    { params: id, body: previewSchedule },
  ),
  setScheduleModel: route(
    'PUT',
    '/api/schedules/:id/model',
    'Set the model for a schedule',
    schedule,
    { params: id, body: scheduleModel },
  ),
  runSchedule: route(
    'POST',
    '/api/schedules/:id/run',
    'Start an extra run',
    z.object({ turnId: z.uuid(), activeRun: activeRun.nullable() }),
    { params: id, body: runSchedule },
  ),
  stopScheduleRun: route(
    'POST',
    '/api/schedules/:id/runs/:turnId/stop',
    'Stop a schedule run',
    ok,
    { params: id.extend({ turnId: z.uuid() }) },
  ),
  listScheduleRuns: route(
    'GET',
    '/api/schedule-runs',
    'Read schedule run history',
    scheduleHistory,
    { querystring: historySchema },
  ),
  listTasks: route('GET', '/api/tasks', 'List tasks, including closed tasks', z.array(task)),
  getTask: route('GET', '/api/tasks/:id', 'Read a task and its events', taskDetail, { params: id }),
};
