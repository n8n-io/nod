import { z } from 'zod';
import { isMessageReaction } from './emoji.ts';

export const cedarChannel = {
  id: 'cedar',
  accountId: 'companion',
  senderId: 'paired-owner',
  statusPath: '/api/channels/cedar/v1/status',
  messagesPath: '/api/channels/cedar/v1/messages',
  attachmentsPath: '/api/channels/cedar/v1/attachments',
  approvalsPath: '/api/channels/cedar/v1/approvals',
  questionsPath: '/api/channels/cedar/v1/questions',
  filesPath: '/api/channels/cedar/v1/files',
  commandsPath: '/api/channels/cedar/v1/commands',
  answersPath: '/api/channels/cedar/v1/answers',
  settlementPath: '/api/channels/cedar/v1/approval-settlement',
  decisionsPath: '/api/channels/cedar/v1/decisions',
  bugReportsPath: '/api/channels/cedar/v1/bug-reports',
  modelsPath: '/api/channels/cedar/v1/models',
} as const;

const cedarModelEffort = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const cedarModelIdentity = z
  .object({ connectionId: z.uuid(), modelId: z.string().regex(/^[a-f0-9]{64}$/u) })
  .strict();
const cedarModelSelection = cedarModelIdentity.extend({ effort: cedarModelEffort });
export const cedarModelChoice = cedarModelIdentity.extend({
  name: z.string().min(1).max(160),
  provider: z.enum(['compatible', 'openai', 'anthropic', 'google']),
  providerName: z.string().min(1).max(64),
  origin: z.string().min(1).max(255),
  efforts: z
    .array(cedarModelEffort)
    .min(1)
    .max(7)
    .refine((value) => new Set(value).size === value.length),
});
export const cedarModelChoiceLimit = 128;
export const cedarModelPayloadLimit = 96 * 1024;
export const cedarModelSnapshot = z
  .object({
    version: z.literal(1),
    selection: cedarModelSelection.nullable(),
    choices: z.array(cedarModelChoice).max(cedarModelChoiceLimit),
  })
  .strict();
export const cedarModelUpdate = z
  .object({ expected: cedarModelSelection.nullable(), selection: cedarModelSelection })
  .strict();
export type CedarModelChoice = z.infer<typeof cedarModelChoice>;
export type CedarModelSnapshot = z.infer<typeof cedarModelSnapshot>;
export type CedarModelSelection = z.infer<typeof cedarModelSelection>;
export type CedarModelUpdate = z.infer<typeof cedarModelUpdate>;

export const cedarMessageBody = z
  .object({
    messageId: z.uuid().transform((id) => id.toLowerCase()),
    replyToMessageId: z
      .uuid()
      .transform((id) => id.toLowerCase())
      .optional(),
    taskReplyId: z
      .uuid()
      .transform((id) => id.toLowerCase())
      .optional(),
    threadId: z.uuid().transform((id) => id.toLowerCase()),
    chatClearedAt: z.string().min(1).max(128).nullable(),
    text: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .refine((text) => !text.includes('\0')),
  })
  .strict();

export const cedarDecisionBody = cedarMessageBody
  .omit({ text: true, replyToMessageId: true, taskReplyId: true })
  .extend({
    approvalId: z.uuid().transform((id) => id.toLowerCase()),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    approved: z.boolean(),
  })
  .strict();
export type CedarDecision = z.infer<typeof cedarDecisionBody>;

export const cedarBugReportDecisionBody = cedarDecisionBody
  .omit({ approvalId: true, approved: true })
  .extend({ attempt: z.number().int().min(0).max(2_147_483_647).nullable().default(null) });

const questionAnswer = z.union([
  z
    .object({
      choiceIds: z
        .array(z.uuid().transform((id) => id.toLowerCase()))
        .min(1)
        .max(6),
    })
    .strict(),
  z
    .object({
      text: z
        .string()
        .trim()
        .min(1)
        .max(4000)
        .refine((text) => !text.includes('\0')),
    })
    .strict(),
]);

export const cedarQuestionAnswerBody = cedarMessageBody
  .omit({ text: true, replyToMessageId: true, taskReplyId: true })
  .extend({
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    answer: questionAnswer,
  })
  .strict();
export type CedarQuestionAnswer = z.infer<typeof cedarQuestionAnswerBody>;

export const cedarCommandBody = cedarMessageBody
  .omit({ messageId: true, text: true, replyToMessageId: true, taskReplyId: true })
  .extend({
    requestId: z.uuid().transform((id) => id.toLowerCase()),
    command: z.enum(['tasks', 'status', 'stop', 'clear', 'react', 'memory', 'usage']),
    target: z
      .uuid()
      .transform((id) => id.toLowerCase())
      .optional(),
    reaction: z.string().refine(isMessageReaction).nullable().optional(),
    confirmClear: z.literal(true).optional(),
  })
  .strict()
  .refine(({ command, target, confirmClear, reaction }) => {
    if (command === 'react') return Boolean(target) && reaction !== undefined && !confirmClear;
    if (reaction !== undefined) return false;
    return command === 'clear'
      ? !target && confirmClear === true
      : !confirmClear && (target === undefined || command === 'status' || command === 'stop');
  });
export type CedarCommand = z.infer<typeof cedarCommandBody>;
