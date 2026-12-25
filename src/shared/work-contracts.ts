import { z } from 'zod';

export const modelSelectionInput = z
  .object({
    connectionId: z.uuid(),
    modelId: z.string().min(1).max(200),
    effort: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']),
  })
  .strict();

export const turnStatus = z.enum([
  'queued',
  'running',
  'succeeded',
  'waiting',
  'failed',
  'cancelled',
]);
export const taskStatus = z.enum([
  'queued',
  'working',
  'needs_you',
  'waiting',
  'scheduled',
  'failed',
  'done',
  'cancelled',
]);
export const phoneOffer = z.object({
  turnId: z.uuid().optional(),
  messageId: z.string().optional(),
  trigger: z.enum(['schedule', 'first_answer']).optional(),
  channels: z.array(z.enum(['telegram', 'whatsapp'])),
});
const instant = z.iso.datetime({ offset: true });
export const taskCancelReason = z.enum([
  'owner_stopped',
  'owner_stopped_all',
  'owner_stopped_bot',
  'question_dismissed',
  'nod_stopped',
  'nod_stopped_all',
  'nod_closed',
  'chat_cleared',
  'bot_removed',
  'schedule_changed',
]);
export const taskWait = z.object({ who: z.string(), via: z.string() });
export const task = z.object({
  delegation: z
    .object({
      messageId: z.string(),
      resultId: z.string().nullable(),
      name: z.string(),
      parentId: z.string().nullable(),
    })
    .optional(),
  id: z.uuid(),
  title: z.string(),
  doneWhen: z.string(),
  now: z.string(),
  result: z.string(),
  status: taskStatus,
  question: z.string().nullable(),
  questionMessageId: z.uuid().nullable().optional(),
  finishMessageId: z.uuid().nullable().optional(),
  browserHandoff: z.boolean().optional(),
  waitingFor: z.array(taskWait),
  nextCheck: instant.nullable(),
  createdAt: instant,
  updatedAt: instant,
  closedAt: instant.nullable(),
  cancelReason: taskCancelReason.nullable().optional(),
  messageId: z.uuid().nullable().optional(),
  steps: z.array(z.string()).optional(),
  stepIndex: z.int().optional(),
  revision: z.int().optional(),
  appliedRevision: z.int().optional(),
  model: modelSelectionInput.nullable().optional(),
  botId: z.uuid().nullable().optional(),
  work: z.enum(['chat', 'schedule', 'background']).optional(),
  scheduleModel: modelSelectionInput.optional(),
});
export const taskDetail = z.object({
  task,
  events: z.array(
    z.object({
      id: z.union([z.uuid(), z.templateLiteral([z.uuid(), ':stopped'])]),
      type: z.string(),
      summary: z.string(),
      site: z.string().nullable(),
      runId: z.uuid().nullable(),
      parentRunId: z.uuid().nullable(),
      createdAt: instant,
    }),
  ),
});
const observed = { sourceUrl: z.string(), summary: z.string(), checkedAt: instant };
export const scheduleObservation = z.discriminatedUnion('status', [
  z.object({ ...observed, status: z.literal('verified'), value: z.string() }),
  z.object({ ...observed, status: z.literal('unavailable'), value: z.null() }),
]);
export const channelBlockReason = z.enum([
  'message_owner_changed',
  'question_closed',
  'channel_access_changed',
  'reply_window_closed',
  'message_changed',
  'presentation_unavailable',
  'thread_changed',
]);
export const scheduleRunDelivery = z.object({
  target: z.enum(['web', 'telegram', 'whatsapp']),
  result: z.enum(['sent', 'blocked', 'not_routed', 'waiting', 'not_confirmed', 'nothing_sent']),
  reason: channelBlockReason.nullable(),
});
export const scheduleRun = z.object({
  id: z.uuid(),
  scheduleId: z.uuid(),
  title: z.string(),
  turnId: z.uuid(),
  scheduledFor: instant,
  timeZone: z.string(),
  createdAt: instant,
  status: turnStatus,
  error: z.string().nullable(),
  modelFailed: z.boolean().optional(),
  observation: scheduleObservation.nullable(),
  messageId: z.uuid().nullable(),
  messagePreview: z.string().nullable(),
  messageText: z.string().nullable(),
  attachmentMessageId: z.uuid().nullable(),
  quiet: z.boolean().optional(),
  costUsd: z.number().nullable().optional(),
  delivery: scheduleRunDelivery.nullable().optional(),
});
export const scheduleHistory = z.object({
  runs: z.array(scheduleRun),
  nextCursor: z.string().nullable(),
});
export const activeRun = z.object({
  runId: z.uuid(),
  turnId: z.uuid(),
  status: z.enum(['queued', 'running', 'waiting']),
  questionMessageId: z.uuid().nullable(),
});
export const schedule = z.object({
  id: z.uuid(),
  title: z.string(),
  prompt: z.string(),
  kind: z.enum(['once', 'recurring']),
  cron: z.string().nullable(),
  runAt: instant.nullable(),
  timeZone: z.string(),
  enabled: z.boolean(),
  needsInstruction: z.boolean().optional(),
  revision: z.int(),
  nextRun: instant.nullable(),
  lastRun: scheduleRun.nullable(),
  activeRun: activeRun.nullable(),
  baselineObservation: scheduleObservation.nullable(),
  watch: z.array(z.uuid()).nullable(),
  model: modelSelectionInput.nullable(),
  monthlyUsd: z.number().nullable(),
  runUsd: z.number().nullable(),
  botId: z.uuid().nullable().optional(),
});
