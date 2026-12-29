import { z } from 'zod';

const trustSourceSchema = z.enum([
  'chat',
  'task',
  'started',
  'schedule',
  'event',
  'check',
  'resume',
]);
export type TrustSource = z.infer<typeof trustSourceSchema>;

export const trustBecauseSchema = z.union([
  z.object({ kind: z.literal('message'), text: z.string(), whole: z.literal(true).optional() }),
  z.object({ kind: z.enum(['schedule', 'standing', 'rule']), text: z.string() }),
  z.object({ kind: z.literal('approved') }),
  z.object({ kind: z.literal('scheduleApproval') }),
  z
    .object({ kind: z.string(), text: z.string() })
    .transform(({ text }) => ({ kind: 'rule' as const, text })),
]);
export type TrustBecause = z.infer<typeof trustBecauseSchema>;

const trustActionSchema = z.object({
  label: z.string(),
  target: z.string().optional(),
  because: trustBecauseSchema.optional(),
  read: z.literal(true).optional(),
});
export type TrustAction = z.infer<typeof trustActionSchema>;

const trustStepSchema = z.object({
  at: z.string(),
  kind: z.enum(['model', 'action', 'tool', 'note', 'reply']),
  title: z.string(),
  detail: z.string().optional(),
  because: trustBecauseSchema.optional(),
  costUsd: z.number().optional(),
  helper: z.literal(true).optional(),
  failed: z.literal(true).optional(),
  command: z
    .object({
      id: z.string(),
      command: z.string(),
      state: z.enum(['running', 'finished', 'failed', 'interrupted']),
      exitCode: z.number().nullable(),
      output: z.string().optional(),
    })
    .optional(),
});
export type TrustStep = z.infer<typeof trustStepSchema>;

export const trustStepPageSchema = z.object({ steps: z.array(trustStepSchema), total: z.number() });
export type TrustStepPage = z.infer<typeof trustStepPageSchema>;

const trustModelSchema = z.object({
  provider: z.string().nullable(),
  model: z.string().nullable(),
  billing: z.enum(['api', 'plan']),
});
export type TrustModel = z.infer<typeof trustModelSchema>;

const trustEntrySchema = z.object({
  id: z.string(),
  messageId: z.string().nullable(),
  at: z.string(),
  title: z.string(),
  source: trustSourceSchema,
  channel: z.string(),
  error: z.string().nullable(),
  costUsd: z.number().nullable(),
  models: z.array(trustModelSchema),
  pricing: z.enum(['plan', 'unpriced']).optional(),
  actions: z.array(trustActionSchema),
});
export type TrustEntry = z.infer<typeof trustEntrySchema>;

export const trustPageSchema = z.object({
  entries: z.array(trustEntrySchema),
  next: z.object({ at: z.string(), id: z.string() }).nullable(),
});
export type TrustPage = z.infer<typeof trustPageSchema>;

export const trustViewSchema = trustPageSchema.extend({
  week: z.object({
    things: z.number(),
    actions: z.number(),
    spentUsd: z.number(),
    planUsd: z.number(),
  }),
  month: z.object({
    start: z.string(),
    timeZone: z.string().optional(),
    days: z.number(),
    elapsedDays: z.number(),
    spentUsd: z.number(),
    forecastUsd: z.number(),
    planUsd: z.number(),
    daily: z.array(z.number()),
    unpriced: z.boolean(),
    planUsage: z.boolean(),
    proactiveUsd: z.number(),
  }),
  limit: z.object({ monthlyUsd: z.number(), reached: z.boolean() }).nullable(),
  taskUsd: z.number().nullable(),
  preparation: z
    .object({
      monthlyUsd: z.number(),
      spentUsd: z.number(),
      reservedUsd: z.number().optional(),
      reached: z.boolean(),
      exhausted: z.boolean(),
    })
    .optional(),
});
export type TrustView = z.infer<typeof trustViewSchema>;
