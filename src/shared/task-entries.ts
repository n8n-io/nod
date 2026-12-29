import { z } from 'zod';
import { modelSelectionSchema } from './model-selection.ts';

const taskStatusSchema = z.enum([
  'queued',
  'working',
  'needs_you',
  'waiting',
  'scheduled',
  'failed',
  'done',
  'cancelled',
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

const taskCancelReasons = [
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
] as const;
export type TaskCancelReason = (typeof taskCancelReasons)[number];

const taskWaitSchema = z.object({ who: z.string(), via: z.string() });
export type TaskWait = z.infer<typeof taskWaitSchema>;

const taskSchema = z.object({
  delegation: z
    .object({
      messageId: z.string(),
      resultId: z.string().nullable(),
      name: z.string().nullable(),
      parentId: z.string().nullable(),
    })
    .optional(),
  id: z.string(),
  title: z.string(),
  doneWhen: z.string(),
  now: z.string(),
  result: z.string(),
  status: taskStatusSchema,
  question: z.string().nullable(),
  questionMessageId: z.string().nullable().optional(),
  finishMessageId: z.string().nullable().optional(),
  browserHandoff: z.boolean().optional(),
  waitingFor: z.array(taskWaitSchema),
  nextCheck: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  closedAt: z.string().nullable(),
  cancelReason: z
    .string()
    .nullable()
    .transform((value) => taskCancelReasons.find((reason) => reason === value) ?? null)
    .optional(),
  messageId: z.string().nullable().optional(),
  steps: z.array(z.string()).optional(),
  stepIndex: z.number().optional(),
  revision: z.number().optional(),
  appliedRevision: z.number().optional(),
  model: modelSelectionSchema.nullable().optional(),
  botId: z.string().nullable().optional(),
  work: z.enum(['chat', 'schedule', 'background']).optional(),
  scheduleModel: modelSelectionSchema.optional(),
});
export type Task = z.infer<typeof taskSchema>;

export const taskListSchema = z.array(taskSchema);
