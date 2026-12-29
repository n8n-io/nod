import { z } from 'zod';

export const localKeepOutSchema = z.object({
  available: z.boolean(),
  paths: z.array(z.string()),
});
export type LocalKeepOut = z.infer<typeof localKeepOutSchema>;

export const computerUseStatusSchema = z.object({
  available: z.boolean(),
  platform: z.string(),
  enabled: z.boolean(),
  keptOut: z.array(z.string()),
  permissions: z.object({
    accessibility: z.string(),
    screen: z.string(),
    ready: z.boolean(),
    sandboxed: z.boolean(),
  }),
});
export type ComputerUseStatus = z.infer<typeof computerUseStatusSchema>;

export const computerKeptOutNamesSchema = z.object({
  names: z.record(z.string(), z.string()),
});
