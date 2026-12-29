import { z } from 'zod';

const modelEffortSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export type ModelEffort = z.infer<typeof modelEffortSchema>;

export const modelSelectionSchema = z.object({
  connectionId: z.string(),
  modelId: z.string(),
  effort: modelEffortSchema,
});
export type ModelSelection = z.infer<typeof modelSelectionSchema>;

export const modelIssueSchema = z.object({ reason: z.string() });
export type ModelIssue = z.infer<typeof modelIssueSchema>;
