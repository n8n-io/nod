import { z } from 'zod';
import { trustBecauseSchema } from './trust-entries';

const vaultActivityEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  action: z.string(),
  origin: z.string(),
  itemId: z.string().optional(),
  itemKind: z.string().optional(),
  amount: z.object({ minor: z.number(), currency: z.string() }).optional(),
  task: z.string(),
  reason: z.string(),
  because: trustBecauseSchema.optional(),
});
export type VaultActivityEntry = z.infer<typeof vaultActivityEntrySchema>;

export const vaultActivitySchema = z.object({
  week: z.object({ signIns: z.number(), payments: z.number(), held: z.number() }),
  entries: z.array(vaultActivityEntrySchema),
  next: z.object({ at: z.string(), id: z.string() }).optional(),
});
export type VaultActivity = z.infer<typeof vaultActivitySchema>;
