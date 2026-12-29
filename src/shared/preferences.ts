import { z } from 'zod';

export const preferencesSchema = z.object({
  speechVoice: z.string().nullable(),
  speechReply: z.enum(['auto', 'voice', 'always', 'never']),
  notificationRule: z.string(),
  rules: z.string(),
  timeZone: z.string().nullable(),
  locale: z.string().nullable(),
  hourCycle: z.enum(['auto', 'h12', 'h23']),
  quietHoursEnabled: z.boolean(),
  quietStart: z.string(),
  quietEnd: z.string(),
  proactivePaused: z.boolean(),
  localFilesEnabled: z.boolean(),
});
export type Preferences = z.infer<typeof preferencesSchema>;
