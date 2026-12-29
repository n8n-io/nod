import { z } from 'zod';
import { modelSelectionSchema } from './model-selection.ts';

const scheduleObservationFields = {
  sourceUrl: z.string(),
  summary: z.string(),
  checkedAt: z.string(),
};
const scheduleObservationSchema = z.discriminatedUnion('status', [
  z.object({ ...scheduleObservationFields, status: z.literal('verified'), value: z.string() }),
  z.object({ ...scheduleObservationFields, status: z.literal('unavailable'), value: z.null() }),
]);
export type ScheduleObservation = z.infer<typeof scheduleObservationSchema>;

const channelBlockReasonSchema = z.enum([
  'message_owner_changed',
  'question_closed',
  'channel_access_changed',
  'reply_window_closed',
  'message_changed',
  'presentation_unavailable',
  'thread_changed',
  'service_refused',
]);
export type ChannelBlockReason = z.infer<typeof channelBlockReasonSchema>;

const scheduleRunDeliverySchema = z.object({
  target: z.enum(['web', 'telegram', 'whatsapp']),
  result: z.enum(['sent', 'blocked', 'not_routed', 'waiting', 'not_confirmed', 'nothing_sent']),
  reason: channelBlockReasonSchema.nullable(),
});
export type ScheduleRunDelivery = z.infer<typeof scheduleRunDeliverySchema>;

const scheduleRunSchema = z.object({
  id: z.string(),
  scheduleId: z.string(),
  title: z.string(),
  turnId: z.string(),
  scheduledFor: z.string(),
  timeZone: z.string(),
  createdAt: z.string(),
  status: z.string(),
  error: z.string().nullable(),
  modelFailed: z.boolean().optional(),
  observation: scheduleObservationSchema.nullable(),
  messageId: z.string().nullable(),
  messagePreview: z.string().nullable(),
  messageText: z.string().nullable(),
  attachmentMessageId: z.string().nullable(),
  quiet: z.boolean().optional(),
  costUsd: z.number().nullable().optional(),
  delivery: scheduleRunDeliverySchema.nullable().optional(),
});
export type ScheduleRun = z.infer<typeof scheduleRunSchema>;

export const scheduleHistorySchema = z.object({
  runs: z.array(scheduleRunSchema),
  nextCursor: z.string().nullable(),
});
export type ScheduleHistory = z.infer<typeof scheduleHistorySchema>;

const scheduleSchema = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  kind: z.string(),
  cron: z.string().nullable(),
  runAt: z.string().nullable(),
  timeZone: z.string(),
  enabled: z.boolean(),
  needsInstruction: z.boolean().optional(),
  revision: z.number(),
  nextRun: z.string().nullable(),
  lastRun: scheduleRunSchema.nullable(),
  activeRun: z
    .object({
      runId: z.string(),
      turnId: z.string(),
      status: z.enum(['queued', 'running', 'waiting']),
      questionMessageId: z.string().nullable(),
    })
    .nullable(),
  baselineObservation: scheduleObservationSchema.nullable(),
  watch: z.array(z.string()).nullable(),
  model: modelSelectionSchema.nullable(),
  monthlyUsd: z.number().nullable(),
  runUsd: z.number().nullable(),
  botId: z.string().nullable().optional(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

export const scheduleListSchema = z.array(scheduleSchema);
