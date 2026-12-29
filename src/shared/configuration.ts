import { z } from 'zod';
import { modelIssueSchema, modelSelectionSchema } from './model-selection.ts';

export const configurationSchema = z.object({
  provider: z.string(),
  model: z.string(),
  llmReady: z.boolean(),
  modelReconnect: z.boolean(),
  modelChecking: z.boolean().optional(),
  modelIssue: modelIssueSchema.optional(),
  modelAlternative: modelSelectionSchema.extend({ label: z.string() }).optional(),
  integrationsReady: z.boolean(),
  conversationResetEnabled: z.boolean(),
});
export type Configuration = z.infer<typeof configurationSchema>;
