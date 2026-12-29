import { z } from 'zod';
import { modelSelectionSchema } from './model-selection.ts';

const workUsageSchema = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  cacheWrite1h: z.number(),
  agentUsd: z.number(),
  otherUsd: z.number(),
  models: z.array(z.string()),
  pricingSignatures: z.array(z.string().nullable()),
  tokensAbove: z.array(
    z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()]),
  ),
});

export const workUsageResponseSchema = z.object({
  lanes: z.object({
    chat: workUsageSchema,
    schedule: workUsageSchema,
    background: workUsageSchema,
  }),
  schedules: z.record(z.string(), workUsageSchema),
  tasks: z.record(z.string(), workUsageSchema),
  own: z.array(
    workUsageSchema.extend({
      kind: z.enum(['chat', 'schedule', 'background']),
      task: modelSelectionSchema.nullable(),
      schedule: modelSelectionSchema.nullable(),
    }),
  ),
});
export type WorkUsageResponse = z.infer<typeof workUsageResponseSchema>;
