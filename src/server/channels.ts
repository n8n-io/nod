import { validateInstructionChange } from './owner-instructions.ts';
import {
  CedarProactiveLinks,
  currentCedarLinkSql,
  registerCedarLink,
} from './cedar-proactive-link.ts';
import {
  cedarQuestionReactionPrefix,
  chatClearMarkerSql,
  laterSupersedingTurnSql,
} from './turn-chain.ts';
import { presentationSchema, presentationText } from '../shared/presentation.ts';
import {
  answerChoicesSchema,
  choiceAnswerText,
  questionWithChoices,
  type QuestionAnswer,
} from '../shared/answer-choices.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { Artifact, SubmitMessageResponse, Task } from '../shared/contracts.ts';
import type { FastifyInstance } from 'fastify';
import pg, { type Pool, type PoolClient } from 'pg';
import { z } from 'zod';
import {
  classifyVerificationReply,
  codeBearingPaymentReply,
  labeledVerificationCode,
  securityCodeIn,
} from '../shared/verification-code.ts';
import { isMessageReaction } from '../shared/emoji.ts';
import { transaction } from './transaction.ts';
import { logFailure, logRepeatedFailure } from './failure-log.ts';
import {
  confirmationText,
  languageText,
  publicText,
  safePlainApprovalField,
} from './communication.ts';
import { ChannelMediaFailure, type ChannelMedia } from './channel-media.ts';
import type { WorkAdmission } from './work-admission.ts';
import type { LiveWork } from './activity.ts';
import { MessagingConnectionError } from '../ports/messaging.ts';
import type {
  ChannelPairingRequest,
  InboundApproval,
  InboundInteraction,
  InboundMessage,
  InboundNewMessage,
  InboundReaction,
  MessagingAttachment,
  MessagingChannel,
  MessagingTransport,
  TapResult,
  NewMessageContext,
} from '../ports/messaging.ts';
import { createCardInteractions } from './card-interactions.ts';
import type { ChatConfirmationInput } from './approvals.ts';
import { channelText } from './channel-text.ts';
import { appPages, preparedWorkId } from '../shared/app-links.ts';
import {
  cedarChannel,
  cedarBugReportDecisionBody,
  cedarMessageBody,
  cedarDecisionBody,
  cedarQuestionAnswerBody,
  cedarCommandBody,
  cedarModelUpdate,
  type CedarCommand,
  type CedarQuestionAnswer,
  type CedarDecision,
} from '../shared/cedar-channel.ts';
import type { registerFeedback } from './feedback.ts';
import type { createModelService } from './models.ts';
import {
  cedarApprovalReview,
  cedarSchedulePauseReview,
  cedarSchedulePauseActions,
  cedarCalendarCreateAction,
  cedarCalendarDeleteAction,
  cedarCalendarPatchAction,
  cedarDraftAction,
  cedarDeleteDraftAction,
  cedarDeleteMessageAction,
  cedarGmailLabelAction,
  cedarGmailRestoreAction,
  cedarGmailTrashAction,
  cedarSendAction,
  type CedarApprovalRow,
} from './cedar-approvals.ts';
import { gmailPriorityLabels } from './action-presentation.ts';
import { cedarHandoffLink, cedarQuestion } from './cedar-questions.ts';
import {
  CedarUploadFailure,
  checkCedarUploadRequest,
  readCedarUpload,
} from './cedar-incoming-files.ts';
import { pendingAnswerChoicesSql } from './answer-choices.ts';

const replyCommand = /^\/(memory|context|usage)(?:@[A-Za-z0-9_]+)?$/i;
const taskCommand = /^\/(tasks|status|stop|clear)(?:@[A-Za-z0-9_]+)?$/i;

export type ChannelPresentation =
  | {
      kind: 'delivery';
      text: string;
      attachments: 'none' | 'pending' | 'in_nod';
      secureAction: boolean;
      files?: string[];
    }
  | { kind: 'verification_refused' }
  | {
      kind: 'media_failure';
      reason: ChannelMediaFailure['reason'];
      fileLimitMb?: number;
      languageMessage?: { at: string; text: string };
    }
  | { kind: 'paired'; channel: string }
  | {
      kind: 'command';
      command: 'memory' | 'usage' | 'tasks' | 'status' | 'stop';
      data: object;
      attachments?: 'none' | 'pending' | 'in_nod';
    };

interface ChannelOptions {
  present?: (threadId: string | null, input: ChannelPresentation) => Promise<string>;
  admission?: WorkAdmission;
  cedarRelay?: boolean;
  cedarProactive?: boolean;
  cedarModels?: Pick<ReturnType<typeof createModelService>, 'cedarModels' | 'selectCedarModel'>;
  cedarApprovalBinding?: (connectionId: string, client?: PoolClient) => Promise<string | undefined>;
  cedarFeedback?: Pick<
    Awaited<ReturnType<typeof registerFeedback>>,
    'reviewCedarDrafts' | 'sendReviewedCedarDraft'
  >;
  ownerId: string;
  transport: MessagingTransport;
  acceptVerification?: (
    text: string,
    input: {
      clientMessageId: string;
      channel: string;
      threadId?: string;
      replyToMessageId?: string;
      receiptOnly?: boolean;
      persistOrdinary: (client: PoolClient) => Promise<void>;
    },
  ) => Promise<
    | {
        turnId?: string | null;
        threadId?: string;
        messageText?: string;
        verificationStatus?: SubmitMessageResponse['verificationStatus'];
      }
    | undefined
  >;
  submit: (
    text: string,
    sourceId: string,
    client: PoolClient,
    channel: string,
    messageId: string,
    answer?: ChatConfirmationInput['answer'],
    replyToMessageId?: string,
    attachments?: Artifact[],
    onInserted?: () => void,
    stopSignal?: AbortSignal,
  ) => Promise<string>;
  submitNewMessage?: (
    client: PoolClient,
    input: NewMessageContext & {
      text: string;
      prompt?: string;
      attachments?: Artifact[];
      sourceId: string;
      channel: string;
      messageId: string;
      signal: AbortSignal;
    },
  ) => Promise<string | null>;
  canReply?: (client: PoolClient, threadId: string, messageId: string) => Promise<boolean>;
  stopSignal?: () => AbortSignal;
  messageAccepted?: () => (channel: string) => void;
  answer?: (
    text: string,
    channel: string,
    replyToMessageId?: string,
  ) => Promise<ChatConfirmationInput['answer']>;
  acceptApproval?: (
    client: PoolClient,
    input: {
      threadId: string;
      messageId: string;
      approvalId: string;
      channel: string;
      approved: boolean;
      label?: string;
      stopSignal?: AbortSignal;
    },
  ) => Promise<void>;
  acceptQuestion?: (
    client: PoolClient,
    input: {
      threadId: string;
      turnId: string;
      sourceId: string;
      channel: string;
      messageId: string;
      replyToMessageId: string;
      text: string;
      questionAnswer?: QuestionAnswer;
      stopSignal?: AbortSignal;
    },
  ) => Promise<string>;
  acceptInteraction?: (
    client: PoolClient,
    input: {
      threadId: string;
      sourceId: string;
      channel: string;
      messageId: string;
      replyToMessageId: string;
      text: string;
      choiceIds: string[];
      stopSignal?: AbortSignal;
    },
  ) => Promise<string>;
  reacted?: (messageId: string, reaction: string | null) => Promise<unknown>;
  subscribe: (listener: () => void) => () => void;
  refresh?: () => void;
  intervalMs?: number;
  resolveAttachments?: (
    threadId: string,
    ids: string[],
    options?: { verifyFiles: boolean },
  ) => Promise<MessagingAttachment[]>;
  media?: ChannelMedia;
  modelConfigured?: () => boolean;
  verificationPending?: (channel: string, client?: PoolClient) => Promise<boolean>;
  privateInputPendingInThread?: (threadId: string, client: PoolClient) => Promise<boolean>;
  isRetirableScheduleConfirmation?: (messageId: string) => Promise<boolean>;
  classifyRetiredReply?: (
    text: string,
    expiredConfirmation: string,
  ) => Promise<'new' | 'stale' | 'uncertain'>;
  attributeMediaUsage?(client: PoolClient, ids: string[], turnId: string): Promise<void>;
  pair?: (request: ChannelPairingRequest, signal: AbortSignal) => Promise<boolean>;
  activeThread?: (client: PoolClient) => Promise<{ id: string }>;
  activity?: () => Promise<LiveWork[]>;
  commandReply?: (
    command: 'memory' | 'usage',
  ) => Promise<
    (
      client: PoolClient,
      threadId: string | null,
    ) => Promise<{ text: string; attachments: Artifact[]; presentation?: ChannelPresentation }>
  >;
  taskCommand?: (
    client: PoolClient,
    command: 'tasks' | 'status' | 'stop' | 'clear',
    replyToMessageId?: string,
    hasReply?: boolean,
    channel?: string,
  ) => Promise<{
    threadId: string;
    replies: Array<{ text: string; replyToMessageId?: string; presentation?: ChannelPresentation }>;
    afterCommit?: () => Promise<void>;
  }>;
}
interface ChannelIdentity {
  provider: string;
  account_id: string;
  sender_id: string;
}
interface InboxRow extends ChannelIdentity {
  source_id: string;
  thread_id: string;
  provider_reply_id: string | null;
  text: string;
  message_id: string | null;
  attachments: Artifact[];
  conversation_thread_id: string | null;
  media_usage_ids: string[];
  new_message: unknown;
  state: string;
}
interface OutboxRow extends ChannelIdentity {
  message_id: string;
  source_id: string;
  owner_id: string;
  message_thread_id: string | null;
  thread_id: string;
  text: string;
  stream_id: string | null;
  attachments: unknown[];
  reply_to_message_id: string | null;
  presentation: ChannelPresentation | null;
  message_presentation: unknown;
  answer_choices: unknown;
  answer_choices_pending: boolean;
  browser_handoff: boolean;
  cedar_background: boolean;
}
const newMessageSchema = z
  .object({
    threadId: z.uuid(),
    replyToMessageId: z.uuid().optional(),
    taskReplyId: z.uuid().optional(),
    chatClearedAt: z.string().min(1).max(128).nullable(),
  })
  .strict()
  .refine(({ taskReplyId, replyToMessageId }) => !taskReplyId || Boolean(replyToMessageId));
const messageSchema = z
  .object({
    channelId: z.string().regex(/^[a-z][a-z0-9_-]{0,50}$/),
    accountId: z.string().min(1),
    senderId: z.string().min(1),
    messageId: z.string().min(1),
    threadId: z.string().min(1),
    text: z.string().trim().max(100_000),
    attachments: z
      .array(
        z.object({
          name: z.string().min(1).max(255),
          mimeType: z.string().min(1).max(200),
          size: z.number().int().nonnegative(),
          voice: z.boolean().optional(),
          source: z.enum(['sticker', 'sticker-preview', 'location', 'contact']).optional(),
          read: z.custom<MessagingAttachment['read']>((value) => typeof value === 'function'),
        }),
      )
      .max(10)
      .optional(),
    sentAt: z.date(),
    newMessage: newMessageSchema.optional(),
    replyToMessageId: z.string().min(1).optional(),
  })
  .refine((message) => Boolean(message.text || message.attachments?.length));
const reactionSchema = z.object({
  channelId: z.string().regex(/^[a-z][a-z0-9_-]{0,50}$/),
  accountId: z.string().min(1).max(256),
  senderId: z.string().min(1).max(256),
  messageId: z.string().min(1).max(256),
  reaction: z.string().max(64).refine(isMessageReaction).nullable(),
});

function conversationChannel(row: ChannelIdentity) {
  const identity = createHash('sha256')
    .update(JSON.stringify([row.account_id, row.sender_id]))
    .digest('hex')
    .slice(0, 32);
  return `${row.provider}:${identity}`;
}

const cedarRelayIdentity: ChannelIdentity = {
  provider: cedarChannel.id,
  account_id: cedarChannel.accountId,
  sender_id: cedarChannel.senderId,
};
export const cedarRelayConversation = conversationChannel(cedarRelayIdentity);

const cedarFileLimit = 50 * 1024 * 1024;
const cedarFileNoticeCountLimit = 99;
const cedarFileNoticeNameLimit = 10;
const cedarUnavailableAttachment = 'cedar_attachment_unavailable';
const cedarFileSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(180),
  size: z.number().int().min(0),
  source: z.string().optional(),
});

function visibleCedarFile(value: unknown) {
  const file = cedarFileSchema.safeParse(value);
  if (!file.success) return;
  const { name, source } = file.data;
  if (
    source === 'browser_screenshot' ||
    name.startsWith('.') ||
    name.trim() !== name ||
    /[/\\:\p{Cc}]/u.test(name) ||
    confirmationText(name) !== name ||
    channelText(name).text !== name
  )
    return;
  return file.data;
}

const cedarOmissionKind = z.enum(['tooLarge', 'unavailable']);
const cedarOmission = z.strictObject({
  id: z.uuid(),
  kind: cedarOmissionKind,
  name: z.string().optional(),
});
type CedarOmission = z.infer<typeof cedarOmission>;
type CedarFileNoticeItem = { name: string; kind: CedarOmission['kind'] };
export type CedarFileNotice = {
  messageId: string;
  kind: CedarOmission['kind'];
  details?: { tooLarge: number; unavailable: number };
  items?: CedarFileNoticeItem[];
};

function ordinaryCedarOmissionName(name: string) {
  return Buffer.byteLength(name) <= 180 && safePlainApprovalField(name) ? name : undefined;
}

function cedarNoticeTextIsSafe(text: string, attachmentIds: Set<string>) {
  const withoutKnownArtifacts = text.replace(
    /\[((?:\\.|[^\]\\])*)\]\(\/api\/artifacts\/([a-f0-9-]{36})\)/gu,
    (match, label: string, id: string) => (attachmentIds.has(id) ? label : match),
  );
  const safe = channelText(withoutKnownArtifacts);
  return (
    !safe.secureAction &&
    !safe.artifact &&
    publicText(withoutKnownArtifacts) === withoutKnownArtifacts
  );
}

export async function readCedarFileNotices(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  threadId: string,
  clearMarker: string | null,
  messageIds: string[],
): Promise<CedarFileNotice[]> {
  if (!messageIds.length) return [];
  const { rows } = await pool.query<{
    messageId: string;
    text: string;
    reason: string | null;
    attachments: unknown[];
    delivered: string[];
    omissions: unknown;
  }>(
    `SELECT m.id AS "messageId",m.text,m.attachments,o.reason,o.attachment_delivery AS delivered,
       o.attachment_omissions AS omissions
     FROM messages m
     JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
     JOIN channel_outbox o ON o.message_id=m.id AND o.state='sent' AND o.provider_message_ids=ARRAY[m.id::text]
     JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=m.owner_id AND i.thread_id=m.thread_id::text
     LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
     WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.id=ANY($3::uuid[])
       AND th.archived_at IS NULL AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $4::text
       AND m.role='assistant' AND m.hidden_at IS NULL AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
       AND jsonb_typeof(m.attachments)='array'
       AND NOT starts_with(COALESCE(m.stream_id,''),'failure:')
       AND NOT starts_with(COALESCE(m.stream_id,''),'private-handoff:')
       AND (m.turn_id IS NULL OR u.id IS NOT NULL)
       AND u.handoff_browser_id IS NULL AND u.waiting_reason IS DISTINCT FROM 'credentials'
       AND o.approval_delivery IS NULL AND NOT EXISTS (
         SELECT 1 FROM approvals a WHERE a.owner_id=m.owner_id AND a.confirmation_message_id=m.id)
       AND i.provider=$5 AND i.account_id=$6 AND i.sender_id=$7
       AND (o.attachment_omissions<>'[]'::jsonb OR (o.attachment_omissions IS NULL AND (o.reason=$8 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(m.attachments)='array' THEN m.attachments ELSE '[]'::jsonb END) f
         WHERE f->>'id'=ANY(o.attachment_delivery::text[])
           AND jsonb_typeof(f->'size')='number' AND f->'size'>to_jsonb($9::int)))))
     ORDER BY m.created_at DESC,m.id DESC LIMIT 50`,
    [
      ownerId,
      threadId,
      messageIds,
      clearMarker,
      cedarChannel.id,
      cedarChannel.accountId,
      cedarChannel.senderId,
      cedarUnavailableAttachment,
      cedarFileLimit,
    ],
  );
  return rows.flatMap(
    ({ messageId, text, reason, attachments, delivered, omissions }): CedarFileNotice[] => {
      const files = attachments.flatMap((attachment) => {
        const file = visibleCedarFile(attachment);
        return file ? [file] : [];
      });
      if (!files.length) return [];
      if (omissions !== null) {
        const recorded = z.array(cedarOmission).min(1).safeParse(omissions);
        if (!recorded.success) return [];
        const ids = new Set([...delivered, ...recorded.data.map(({ id }) => id)]);
        const deliveredIds = new Set(delivered);
        const visible = new Map(files.map(({ id, name }) => [id, name]));
        if (!cedarNoticeTextIsSafe(text, ids)) return [];
        const details = { tooLarge: 0, unavailable: 0 };
        const items: CedarFileNoticeItem[] = [];
        for (const { id, kind, name } of recorded.data) {
          const currentName = visible.get(id);
          if (
            !deliveredIds.has(id) &&
            visible.delete(id) &&
            details[kind] < cedarFileNoticeCountLimit
          ) {
            details[kind]++;
            if (
              name &&
              name === currentName &&
              ordinaryCedarOmissionName(name) &&
              items.length < cedarFileNoticeNameLimit
            )
              items.push({ name, kind });
          }
        }
        if (!details.tooLarge && !details.unavailable) return [];
        return [{ messageId, kind: details.tooLarge ? 'tooLarge' : 'unavailable', details, items }];
      }
      const unavailable = reason === cedarUnavailableAttachment && delivered.length === 0;
      const visible = files.filter((file) => unavailable || delivered.includes(file.id));
      if (!visible.length || !cedarNoticeTextIsSafe(text, new Set(visible.map(({ id }) => id))))
        return [];
      if (unavailable) return [{ messageId, kind: 'unavailable' }];
      const overflow = visible.some((file) => file.size > cedarFileLimit);
      return overflow ? [{ messageId, kind: 'tooLarge' }] : [];
    },
  );
}

function cedarRoutingAnchor(channelParam: '$2' | '$3' | '$6') {
  return `EXISTS (SELECT 1 FROM threads th JOIN messages source
    ON source.thread_id=th.id AND source.owner_id=th.owner_id
    JOIN turns root ON root.id=source.turn_id AND root.owner_id=source.owner_id AND root.thread_id=source.thread_id
    WHERE th.id=i.conversation_thread_id AND th.owner_id=i.owner_id AND th.archived_at IS NULL
      AND source.id=i.message_id AND source.role='user' AND source.hidden_at IS NULL
      AND source.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
      AND root.channel=${channelParam} AND root.source='user' AND root.explicit_new)`;
}

export type CedarProactiveResult = { messageId: string; kind: 'schedule' | 'nudge' };

export async function readCedarProactiveResults(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  threadId: string,
  clearMarker: string | null,
  messageIds: string[],
  links: string[] = [],
): Promise<CedarProactiveResult[]> {
  if (!messageIds.length) return [];
  const { rows } = await pool.query<
    CedarProactiveResult & { text: string; streamId: string | null }
  >(
    `SELECT m.id AS "messageId", m.text, m.stream_id AS "streamId",
       CASE u.source WHEN 'schedule' THEN 'schedule' ELSE 'nudge' END AS kind
     FROM messages m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
     JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
     JOIN channel_outbox o ON o.message_id=m.id AND o.state='sent' AND o.provider_message_ids=ARRAY[m.id::text]
     JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=m.owner_id AND i.conversation_thread_id=m.thread_id
     WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.id=ANY($3::uuid[])
       AND th.archived_at IS NULL AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $4::text
       AND m.role='assistant' AND m.hidden_at IS NULL AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
       AND octet_length(m.text)<=8192 AND NOT starts_with(COALESCE(m.stream_id,''),'failure:')
       AND (m.text<>'' OR cardinality(o.attachment_delivery)>0)
       AND o.approval_delivery IS NULL AND NOT EXISTS (
         SELECT 1 FROM approvals a WHERE a.owner_id=m.owner_id AND a.confirmation_message_id=m.id)
       AND u.background AND u.status='succeeded' AND u.channel=$5 AND u.handoff_browser_id IS NULL
       AND (u.source='schedule' OR (u.source='event' AND u.proactive AND u.source_id LIKE 'proactivity:%'))
       AND (i.state='submitted' OR (u.channel_source_id=i.source_id AND ${currentCedarLinkSql('$9')})) AND i.channel=$5 AND i.provider=$6 AND i.account_id=$7 AND i.sender_id=$8
     ORDER BY m.created_at DESC,m.id DESC LIMIT 50`,
    [
      ownerId,
      threadId,
      messageIds,
      clearMarker,
      cedarRelayConversation,
      cedarChannel.id,
      cedarChannel.accountId,
      cedarChannel.senderId,
      links,
    ],
  );
  return rows.flatMap(({ messageId, kind, text, streamId }) => {
    const safe = channelText(text);
    if (safe.secureAction || safe.artifact || publicText(text) !== text) return [];
    if (kind === 'nudge') {
      const match = /\n\n\[(?:\\.|[^\]\\])*\]\((\/prepared\/[a-f0-9-]+)\)$/u.exec(text.trim());
      const issue = match && preparedWorkId(match[1]!);
      const stamp = streamId && /^proactive:([a-f0-9-]+):[a-f0-9]{64}$/u.exec(streamId);
      if (!issue || stamp?.[1] !== issue) return [];
    }
    return [{ messageId, kind }];
  });
}

function inboundMessageId(ownerId: string, sourceId: string) {
  const bytes = createHash('sha256')
    .update(JSON.stringify([ownerId, sourceId]))
    .digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const id = bytes.subarray(0, 16).toString('hex');
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
}

async function presentChannelText(
  threadId: string | null,
  input: ChannelPresentation,
  present: ChannelOptions['present'],
) {
  if (!present) throw new Error('Channel presentation is unavailable.');
  const text = z
    .string()
    .trim()
    .min(1)
    .parse(await present(threadId, input));
  const safe = channelText(text);
  if (safe.secureAction || safe.artifact)
    throw new Error('Channel presentation contains a private link.');
  return safe.text;
}

export async function channelReply(
  text: string,
  options: {
    threadId: string | null;
    hasAttachments?: boolean;
    deliversAttachments?: boolean;
    browserHandoff?: boolean;
    present?: ChannelOptions['present'];
    fallbackText?: string;
  },
) {
  const safe = channelText(text);
  const fallback = options.fallbackText ? channelText(options.fallbackText).text : '';
  safe.secureAction ||= options.browserHandoff === true;
  const attachments = options.deliversAttachments
    ? 'pending'
    : options.hasAttachments || safe.artifact
      ? 'in_nod'
      : 'none';
  const needsPresentation =
    safe.secureAction ||
    attachments === 'in_nod' ||
    (attachments === 'pending' && Boolean(safe.text)) ||
    (!safe.text && !fallback && attachments === 'none');
  return needsPresentation
    ? await presentChannelText(
        options.threadId,
        { kind: 'delivery', text: safe.text, attachments, secureAction: safe.secureAction },
        options.present,
      )
    : safe.text || fallback;
}

export async function createChannels(pool: Pool, options: ChannelOptions) {
  const cedarProactiveEnabled = options.cedarRelay === true && options.cedarProactive === true;
  const { ownerId } = options;
  const proactiveLinks = new CedarProactiveLinks();
  let sendFencePool: Pool | undefined;
  const fencePool = () => {
    if (!sendFencePool) {
      sendFencePool = new pg.Pool({
        ...pool.options,
        password: pool.options.password,
        max: 1,
        idleTimeoutMillis: 1000,
      });
      sendFencePool.on('error', (error) => logFailure('database_idle_error', error));
    }
    return sendFencePool;
  };
  let transport = options.transport;
  let channels = transport.channels.map((channel) => ({
    ...channel,
    allowedSenderIds: [...channel.allowedSenderIds],
  }));
  let configuration: Array<{
    provider: string;
    status: MessagingChannel['status'];
    missing: string[];
    available?: boolean;
    error?: string;
  }> = channels.map((channel) => ({
    provider: channel.id,
    status: channel.status,
    missing: channel.missing,
  }));
  function updateConfiguration() {
    for (const channel of transport.channels)
      if (
        channel.error &&
        channel.error !== channels.find((previous) => previous.id === channel.id)?.error
      )
        logRepeatedFailure(
          'channel_connection_failed',
          `${channel.id}:${channel.error}`,
          new MessagingConnectionError(channel.error),
          { provider: channel.id },
        );
    channels = transport.channels.map((channel) => ({
      ...channel,
      allowedSenderIds: [...channel.allowedSenderIds],
    }));
    configuration = channels.map((channel) => ({
      provider: channel.id,
      status: channel.status,
      missing: channel.missing,
      ...(channel.available === undefined ? {} : { available: channel.available }),
      ...(channel.error ? { error: channel.error } : {}),
    }));
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS channel_inbox (
    source_id text PRIMARY KEY, provider text NOT NULL, account_id text NOT NULL, sender_id text NOT NULL,
    thread_id text NOT NULL, text text NOT NULL, received_at timestamptz NOT NULL,
    turn_id uuid REFERENCES turns(id), state text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now(),
    message_id uuid, owner_id text NOT NULL, channel text
  );
  CREATE TABLE IF NOT EXISTS channel_outbox (
    message_id uuid PRIMARY KEY, source_id text NOT NULL REFERENCES channel_inbox(source_id),
    state text NOT NULL DEFAULT 'pending', provider_message_id text, reason text,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS provider_reply_id text;
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]';
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS conversation_thread_id uuid;
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS new_message jsonb;
  ALTER TABLE channel_inbox ADD COLUMN IF NOT EXISTS media_usage_ids text[] NOT NULL DEFAULT '{}';
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS provider_message_ids text[] NOT NULL DEFAULT '{}';
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS approval_delivery text
    CHECK (approval_delivery IN ('buttons','written'));
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS question_delivery text;
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS attachment_delivery uuid[] NOT NULL DEFAULT '{}';
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS attachment_omissions jsonb;
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS presentation jsonb;
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS claim_id uuid;
  ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS live_status text;
  CREATE INDEX IF NOT EXISTS channel_inbox_pending ON channel_inbox(state,created_at);
  CREATE INDEX IF NOT EXISTS channel_outbox_pending ON channel_outbox(state,created_at);
  CREATE INDEX IF NOT EXISTS channel_outbox_source ON channel_outbox(source_id);
  CREATE INDEX IF NOT EXISTS channel_inbox_turn ON channel_inbox(turn_id);
  CREATE INDEX IF NOT EXISTS channel_inbox_channel ON channel_inbox(owner_id,channel,state,received_at DESC)`);
  await pool.query(
    `UPDATE channel_outbox o SET
       state=CASE WHEN o.state='sending' THEN 'uncertain' ELSE 'pending' END,
       reason=CASE WHEN o.state='sending' THEN 'interrupted_send' ELSE NULL END,
       claim_id=NULL,updated_at=now()
     FROM channel_inbox i WHERE o.source_id=i.source_id AND i.owner_id=$1
       AND o.state IN ('preparing','sending')`,
    [ownerId],
  );
  let closed = false;
  let replacing = false;
  let running: Promise<void> | undefined;
  let drainRequested = false;
  let lastError: string | null = null;
  let receiving = new AbortController();
  const pendingMedia = new Map<string, Promise<void>>();
  async function saveReply(
    client: PoolClient,
    sourceId: string,
    threadId: string | null,
    reply: {
      text: string;
      attachments?: Artifact[];
      replyToMessageId?: string;
      presentation?: ChannelPresentation;
    },
  ) {
    const replyId = randomUUID();
    await client.query(
      "INSERT INTO messages(id,owner_id,role,text,thread_id,attachments,reply_to_message_id,created_at) VALUES($1,$2,'assistant',$3,$4,$5,$6,clock_timestamp())",
      [
        replyId,
        ownerId,
        reply.text,
        threadId,
        JSON.stringify(reply.attachments ?? []),
        reply.replyToMessageId ?? null,
      ],
    );
    await client.query(
      'INSERT INTO channel_outbox(message_id,source_id,presentation) VALUES($1,$2,$3)',
      [replyId, sourceId, reply.presentation ? JSON.stringify(reply.presentation) : null],
    );
  }

  async function replyWithoutTurn(
    client: PoolClient,
    inbox: ChannelIdentity & {
      sourceId: string;
      threadId: string;
      sentAt: Date | string;
      text: string;
    },
    compose: (
      threadId: string | null,
    ) =>
      | Promise<{ text: string; attachments?: Artifact[]; presentation?: ChannelPresentation }>
      | { text: string; attachments?: Artifact[]; presentation?: ChannelPresentation },
  ) {
    if (closed || replacing || !permitted(inbox)) throw new Error('Channel configuration changed.');
    const receipt = await client.query(
      `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,message_id,state,owner_id,channel)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'discarded',$9,$10) ON CONFLICT(source_id) DO NOTHING`,
      [
        inbox.sourceId,
        inbox.provider,
        inbox.account_id,
        inbox.sender_id,
        inbox.threadId,
        inbox.text,
        inbox.sentAt,
        inboundMessageId(ownerId, inbox.sourceId),
        ownerId,
        conversationChannel(inbox),
      ],
    );
    if (!receipt.rowCount) return;
    const thread: string | null = options.activeThread
      ? (await options.activeThread(client)).id
      : ((
          await client.query('SELECT id FROM threads WHERE owner_id=$1 AND archived_at IS NULL', [
            ownerId,
          ])
        ).rows[0]?.id ?? null);
    const reply = await compose(thread);
    await saveReply(client, inbox.sourceId, thread, reply);
    if (closed || replacing || !permitted(inbox)) throw new Error('Channel configuration changed.');
  }

  async function acceptReaction(input: InboundReaction, channelId: string) {
    const parsed = reactionSchema.safeParse(input);
    if (!parsed.success || parsed.data.channelId !== channelId || !options.reacted) return;
    const { accountId, senderId, messageId, reaction } = parsed.data;
    const identity = { provider: channelId, account_id: accountId, sender_id: senderId };
    if (closed || replacing || !permitted(identity)) return;
    try {
      const target = await pool.query<{ id: string }>(
        `SELECT m.id FROM messages m JOIN threads th ON th.id=m.thread_id
         WHERE m.owner_id=$5 AND th.owner_id=$5 AND th.archived_at IS NULL AND m.role='assistant' AND m.hidden_at IS NULL AND m.id IN (
           SELECT o.message_id FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id
           WHERE $4=ANY(o.provider_message_ids) AND o.state='sent'
             AND i.provider=$1 AND i.account_id=$2 AND i.sender_id=$3 AND i.owner_id=$5)
         LIMIT 1`,
        [channelId, accountId, senderId, messageId, ownerId],
      );
      if (target.rows[0]) await options.reacted(target.rows[0].id, reaction);
    } catch (cause) {
      logFailure('channel_reaction_failed', cause);
    }
  }

  async function react(messageId: string, reaction: string | null, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const row = (
      await pool.query<ChannelIdentity & { source_id: string; thread_id: string; at: Date }>(
        'SELECT provider,account_id,sender_id,source_id,thread_id,received_at AS at FROM channel_inbox WHERE message_id=$1 AND owner_id=$2',
        [messageId, ownerId],
      )
    ).rows[0];
    if (!row) return 'absent' as const;
    const prefix = `channel:${row.provider}:${row.account_id}:`;
    const replyWindowMs = channels.find((channel) => channel.id === row.provider)?.replyWindowMs;
    if (
      closed ||
      replacing ||
      !transport.react ||
      !permitted(row) ||
      !row.source_id.startsWith(prefix) ||
      (replyWindowMs !== undefined && Date.now() - row.at.getTime() >= replyWindowMs)
    )
      return 'unsupported' as const;
    signal?.throwIfAborted();
    return transport.react({
      channelId: row.provider,
      accountId: row.account_id,
      threadId: row.thread_id,
      messageId: row.source_id.slice(prefix.length),
      reaction,
      signal,
    });
  }

  function permitted(row: ChannelIdentity) {
    updateConfiguration();
    return channels.some(
      (channel) =>
        channel.id === row.provider &&
        channel.status === 'configured' &&
        channel.accountId === row.account_id &&
        channel.allowedSenderIds.includes(row.sender_id),
    );
  }

  function permitsMessage(row: ChannelIdentity, explicit: boolean) {
    return (
      permitted(row) &&
      (channels.find((channel) => channel.id === row.provider)?.requiresExplicitMessages ===
        true) ===
        explicit
    );
  }

  function supportsButton(
    provider: string,
    capability: 'supportsApprovalButtons' | 'supportsChoiceButtons',
  ) {
    return channels.some(
      (channel) =>
        channel.id === provider && channel.status === 'configured' && channel[capability] === true,
    );
  }

  function owned(row: ChannelIdentity) {
    updateConfiguration();
    const channel = channels.find((item) => item.id === row.provider);
    if (!channel || channel.status === 'disabled') return false;
    return channel.allowedSenderIds.length && channel.accountId
      ? permitted(row)
      : channel.status === 'setup_required';
  }

  async function recentOwners(client: Pool | PoolClient, handled: boolean) {
    const rows = await client.query<ChannelIdentity & { channel: string; at: Date }>(
      `SELECT i.provider,i.account_id,i.sender_id,i.channel,max(i.created_at) AS at FROM channel_inbox i
       WHERE i.owner_id=$1 AND i.channel IS NOT NULL AND i.state<>'proactive_link' ${handled ? "AND (i.state='submitted' OR (i.provider IN ('telegram','whatsapp') AND i.state<>'pending'))" : ''}
         AND (NOT $2::boolean OR i.channel<>$3
           ${cedarProactiveEnabled ? `OR ${cedarRoutingAnchor('$3')}` : ''})
       GROUP BY i.provider,i.account_id,i.sender_id,i.channel ORDER BY max(i.created_at) DESC LIMIT 20`,
      [ownerId, handled, cedarRelayConversation],
    );
    return rows.rows.filter(owned);
  }

  async function status(client: Pool | PoolClient = pool) {
    const recent = await recentOwners(client, false);
    return configuration.map((channel) => ({
      ...channel,
      ownerLinked: Boolean(
        channels.find((item) => item.id === channel.provider)?.allowedSenderIds.length,
      ),
      lastMessageAt:
        recent.find((row) => row.provider === channel.provider)?.at.toISOString() ?? null,
    }));
  }

  async function ownerChannel(client: Pool | PoolClient = pool) {
    return (await recentOwners(client, true))[0]?.channel ?? 'web';
  }

  async function proactiveDestination(client: PoolClient) {
    const channel = await ownerChannel(client);
    if (
      channel !== 'web' ||
      !cedarProactiveEnabled ||
      closed ||
      replacing ||
      options.admission?.paused ||
      options.admission?.closed ||
      !permitsMessage(cedarRelayIdentity, true)
    )
      return { channel };
    if (!proactiveLinks.ids().length || !options.activeThread) return { channel };
    await options.activeThread(client);
    return (
      (await proactiveLinks.destination(client, ownerId, cedarRelayConversation)) ?? { channel }
    );
  }

  async function accept(message: InboundMessage, channelId: string) {
    if (!message.attachments?.length) return acceptMessage(message, channelId);
    const source = `${channelId}:${message.accountId}:${message.messageId}`;
    const existing = pendingMedia.get(source);
    if (existing) return existing;
    if (pendingMedia.size >= 4)
      throw Object.assign(new Error('Channel media is busy. Try again.'), { statusCode: 503 });
    const pending = acceptMessage(message, channelId);
    pendingMedia.set(source, pending);
    try {
      await pending;
    } finally {
      if (pendingMedia.get(source) === pending) pendingMedia.delete(source);
    }
  }

  async function nativeReply(
    identity: { provider: string; account_id: string; sender_id: string },
    threadId: string,
    providerId: string,
    database: Pool | PoolClient = pool,
  ): Promise<string | undefined> {
    return (
      await database.query(
        `SELECT o.message_id FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id
         JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id
         WHERE i.owner_id=$1 AND i.provider=$2 AND i.account_id=$3 AND i.sender_id=$4
           AND i.thread_id=$5 AND $6=ANY(o.provider_message_ids) AND o.state='sent'
         UNION ALL
         SELECT message_id FROM channel_inbox WHERE owner_id=$1 AND provider=$2 AND account_id=$3
           AND sender_id=$4 AND thread_id=$5 AND source_id=$7 AND state='submitted'
         LIMIT 1`,
        [
          ownerId,
          identity.provider,
          identity.account_id,
          identity.sender_id,
          threadId,
          providerId,
          `channel:${identity.provider}:${identity.account_id}:${providerId}`,
        ],
      )
    ).rows[0]?.message_id;
  }

  async function pendingChannelApproval(database: Pool | PoolClient, messageId: string) {
    const { rows } = await database.query<{
      approval_id: string;
      thread_id: string;
      text: string;
      title: string | null;
      decline: string | null;
    }>(
      `SELECT a.id AS approval_id,m.thread_id,m.text,a.title,a.decline FROM messages m
       JOIN approvals a ON a.confirmation_message_id=m.id AND a.owner_id=m.owner_id
         AND a.thread_id=m.thread_id AND a.turn_id=m.turn_id
       JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
       WHERE m.id=$1 AND m.owner_id=$2 AND m.role='assistant' AND m.hidden_at IS NULL
         AND m.attachments='[]'::jsonb AND a.status='pending' AND a.action<>'NOD_vault_allow'
         AND u.status IN ('running','waiting') AND u.handoff_browser_id IS NULL
       LIMIT 1`,
      [messageId, ownerId],
    );
    const approval = rows[0];
    if (approval && channelText(approval.text).text === approval.text.trim()) return approval;
  }

  async function settledTelegramApproval(
    database: Pool | PoolClient,
    messageId: string,
    threadId?: string,
  ) {
    const row = (
      await database.query<{ status: string; active: boolean }>(
        `SELECT a.status,u.status IN ('running','waiting') AS active FROM approvals a
         JOIN turns u ON u.id=a.turn_id AND u.owner_id=a.owner_id
         WHERE a.confirmation_message_id=$1 AND a.owner_id=$2
           AND ($3::uuid IS NULL OR a.thread_id=$3)
         ORDER BY (a.status='pending' AND u.status IN ('running','waiting')) DESC,a.id LIMIT 1`,
        [messageId, ownerId, threadId ?? null],
      )
    ).rows[0];
    if (!row || (row.status === 'pending' && row.active)) return undefined;
    return row.status === 'pending' || row.status === 'expired'
      ? ('expired' as const)
      : ('answered' as const);
  }

  async function pendingChannelInteraction(database: Pool | PoolClient, messageId: string) {
    try {
      const { rows } = await database.query<{ id: string; options: Array<{ label: string }> }>(
        `SELECT id,options FROM card_interactions
         WHERE owner_id=$1 AND message_id=$2 AND status='open' AND NOT multiple
         ORDER BY created_at DESC LIMIT 1`,
        [ownerId, messageId],
      );
      const row = rows[0];
      if (!row || !Array.isArray(row.options) || !row.options.length || row.options.length > 6)
        return undefined;
      return row;
    } catch (error) {
      if ((error as { code?: string })?.code === '42P01') return undefined;
      throw error;
    }
  }

  const cardInteractions = createCardInteractions(pool, ownerId);

  async function acceptInteraction(input: InboundInteraction, channelId: string) {
    if (input.channelId !== channelId || !Number.isSafeInteger(input.optionIndex)) return;
    const identity = {
      provider: channelId,
      account_id: input.accountId,
      sender_id: input.senderId,
      thread_id: input.threadId,
    };
    const stop = options.stopSignal?.();
    const signal = stop ? AbortSignal.any([receiving.signal, stop]) : receiving.signal;
    const active = () =>
      !signal.aborted &&
      !options.admission?.paused &&
      !options.admission?.closed &&
      permitted(identity) &&
      supportsButton(channelId, 'supportsChoiceButtons');
    let result: Parameters<InboundInteraction['acknowledge']>[0] = 'unavailable';
    if (active()) {
      result = await transaction<Parameters<InboundInteraction['acknowledge']>[0]>(
        async (client) => {
          const current = await options.activeThread?.(client);
          const row = (
            await client.query<{
              options: Array<{ id: string; label: string }>;
              thread_id: string;
              message_id: string;
            }>(
              `SELECT ci.options,ci.thread_id,ci.message_id
               FROM card_interactions ci JOIN messages m ON m.id=ci.message_id AND m.owner_id=ci.owner_id
               WHERE ci.id=$1 AND ci.owner_id=$2 AND ci.status='open' AND NOT ci.multiple
                 AND m.hidden_at IS NULL AND m.role='assistant' AND m.thread_id=ci.thread_id
               FOR UPDATE OF ci`,
              [input.interactionId, ownerId],
            )
          ).rows[0];
          if (!row || (current && current.id !== row.thread_id)) return 'unavailable';
          const target = await nativeReply(identity, input.threadId, input.messageId, client);
          if (target !== row.message_id || !active()) return 'unavailable';
          const option = row.options?.[input.optionIndex];
          if (!option) return 'unavailable';
          const outcome = await cardInteractions.selectInteraction(client, input.interactionId, [
            option.id,
          ]);
          if (!outcome.ok) return 'unavailable';
          if (!outcome.alreadySelected) {
            const text = choiceAnswerText(outcome.selected);
            const channel = conversationChannel(identity);
            const sourceId = `interaction:${input.interactionId}:${option.id}`;
            const messageId = randomUUID();
            const turnId = options.acceptInteraction
              ? await options.acceptInteraction(client, {
                  threadId: row.thread_id,
                  sourceId,
                  channel,
                  messageId,
                  replyToMessageId: outcome.interaction.messageId,
                  text,
                  choiceIds: outcome.selected.map((opt) => opt.id),
                  stopSignal: stop,
                })
              : await options.submit(
                  text,
                  sourceId,
                  client,
                  channel,
                  messageId,
                  undefined,
                  outcome.interaction.messageId,
                  undefined,
                  undefined,
                  stop,
                );
            await client.query(
              `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,message_id,state,turn_id,owner_id,channel,conversation_thread_id)
               VALUES($1,$2,$3,$4,$5,$6,now(),$7,'submitted',$8,$9,$10,$11) ON CONFLICT(source_id) DO NOTHING`,
              [
                sourceId,
                channelId,
                input.accountId,
                input.senderId,
                input.threadId,
                text,
                messageId,
                turnId,
                ownerId,
                channel,
                row.thread_id,
              ],
            );
          }
          return 'recorded';
        },
        pool,
        signal,
      ).catch((cause) => {
        logFailure('channel_interaction_failed', cause);
        return 'unavailable' as const;
      });
    }
    await input.acknowledge(result).catch((cause) => {
      logRepeatedFailure('channel_interaction_ack_failed', channelId, cause, {
        provider: channelId,
      });
    });
  }

  const legacyCedarFileLimit = 16 * 1024 * 1024;
  const cedarDownloadLimit = (requested?: string) =>
    requested === String(cedarFileLimit) ? cedarFileLimit : legacyCedarFileLimit;
  const spokenQuestionFile = z.object({ id: z.uuid(), source: z.literal('spoken-question') });

  async function cedarFiles(
    client: PoolClient,
    threadId: string,
    limit: number,
    fileId: string | null = null,
  ) {
    const { rows } = await client.query<{ message_id: string; attachment: unknown }>(
      `SELECT m.id AS message_id, a.attachment FROM channel_outbox o
       JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=$1
       JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id
       JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
       LEFT JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
       CROSS JOIN LATERAL jsonb_array_elements(m.attachments) AS a(attachment)
       WHERE i.provider=$2 AND i.account_id=$3 AND i.sender_id=$4 AND i.thread_id=$5::text
         AND m.thread_id=$5::text::uuid AND th.archived_at IS NULL AND m.hidden_at IS NULL
         AND m.role='assistant' AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
         AND NOT starts_with(COALESCE(m.stream_id,''),'failure:')
         AND NOT starts_with(COALESCE(m.stream_id,''),'private-handoff:')
         AND u.handoff_browser_id IS NULL AND u.waiting_reason IS DISTINCT FROM 'credentials'
         AND NOT EXISTS (SELECT 1 FROM approvals ap WHERE ap.owner_id=m.owner_id AND ap.confirmation_message_id=m.id)
         AND o.state='sent' AND o.provider_message_ids=ARRAY[m.id::text]
         AND a.attachment->>'id'=ANY(o.attachment_delivery::text[])
         AND ($6::text IS NULL OR a.attachment->>'id'=$6::text)
         AND a.attachment->'size' BETWEEN '0'::jsonb AND to_jsonb($7::int)
       ORDER BY m.created_at DESC,m.id DESC,a.attachment->>'id' LIMIT 100`,
      [
        ownerId,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
        threadId,
        fileId,
        limit,
      ],
    );
    const files = new Map<string, { id: string; messageId: string; name: string; size: number }>();
    for (const row of rows) {
      const file = visibleCedarFile(row.attachment);
      if (!file || files.has(file.id)) continue;
      const { id, name, size } = file;
      files.set(id, { id, messageId: row.message_id, name, size });
    }
    return [...files.values()];
  }

  function cedarTaskReply(reply: { text: string; presentation?: ChannelPresentation }) {
    if (reply.text) return reply.text;
    const presentation = reply.presentation;
    if (presentation?.kind !== 'command') return 'Nod recorded the command.';
    const data = presentation.data as {
      task?: Pick<Task, 'title' | 'status' | 'now' | 'browserHandoff' | 'steps' | 'stepIndex'> &
        Partial<Pick<Task, 'doneWhen'>>;
      stopped?: string;
      repliedTo?: string;
      tasks?: unknown[];
    };
    if (data.stopped) return 'Nod stopped active work and open tasks.';
    if (data.repliedTo) return 'That message is not linked to a Nod task.';
    if (data.tasks?.length === 0) return 'Nod has no open tasks.';
    if (!data.task?.title) return 'Nod recorded the command.';
    const { title, status, now, browserHandoff, doneWhen, steps, stepIndex } = data.task;
    const safe = (value: string) => channelText(confirmationText(value)).text;
    const heading = safe([title, status.replaceAll('_', ' ')].join(' · '));
    if (browserHandoff) return [heading, 'Continue privately in Nod.'].join('\n\n');
    const goal = doneWhen ? safe(doneWhen) : '';
    const plan = steps
      ?.map((step, index) => {
        const label = safe(step).replace(/\s+/gu, ' ');
        return label && `- [${index < (stepIndex ?? 0) ? 'x' : ' '}] ${label}`;
      })
      .filter(Boolean)
      .join('\n');
    return [heading, safe(now), goal && `**Goal**\n\n${goal}`, plan && `**Plan**\n\n${plan}`]
      .filter(Boolean)
      .join('\n\n');
  }

  async function setCedarReaction(
    client: PoolClient,
    threadId: string,
    messageId: string,
    reaction: string | null,
  ) {
    await client.query(
      `UPDATE messages SET reaction=$2,reaction_revision=reaction_revision+1
       WHERE id=$1 AND owner_id=$3 AND thread_id=$4 AND role='assistant' AND hidden_at IS NULL
       AND reaction IS DISTINCT FROM $2`,
      [messageId, reaction, ownerId, threadId],
    );
  }

  async function recordCedarCommand(
    client: PoolClient,
    input: CedarCommand,
    compose?: Awaited<ReturnType<NonNullable<typeof options.commandReply>>>,
  ) {
    const task = options.taskCommand;
    if (!task) return;
    const sourceId = `cedar-command:${input.requestId}`;
    const existing = await client.query(
      `SELECT thread_id,text,new_message FROM channel_inbox
       WHERE source_id=$1 AND owner_id=$2 AND provider=$3 AND account_id=$4 AND sender_id=$5`,
      [sourceId, ownerId, cedarChannel.id, cedarChannel.accountId, cedarChannel.senderId],
    );
    const request = {
      chatClearedAt: input.chatClearedAt,
      target: input.target ?? null,
      reaction: input.reaction ?? null,
    };
    const previous = existing.rows[0];
    if (previous) {
      return previous.thread_id === input.threadId &&
        previous.text === input.command &&
        previous.new_message?.chatClearedAt === request.chatClearedAt &&
        previous.new_message?.target === request.target &&
        (previous.new_message?.reaction ?? null) === request.reaction
        ? { replay: true as const }
        : undefined;
    }
    const current = await client.query(
      `SELECT 1 FROM threads WHERE id=$1 AND owner_id=$2 AND archived_at IS NULL
       AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $3::text`,
      [input.threadId, ownerId, input.chatClearedAt],
    );
    if (!current.rowCount) return;
    if (input.target) {
      const visible = await client.query(
        `SELECT 1 FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id
         JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id
         JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
         WHERE m.id=$6 AND m.thread_id=$5::text::uuid AND m.role='assistant' AND m.hidden_at IS NULL
           AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
           AND i.owner_id=$1 AND i.provider=$2 AND i.account_id=$3 AND i.sender_id=$4 AND i.thread_id=$5::text
           AND o.state='sent' AND o.provider_message_ids=ARRAY[m.id::text]`,
        [
          ownerId,
          cedarChannel.id,
          cedarChannel.accountId,
          cedarChannel.senderId,
          input.threadId,
          input.target,
        ],
      );
      if (!visible.rowCount) return;
    }

    await client.query(
      `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,
         state,owner_id,channel,conversation_thread_id,new_message)
       VALUES($1,$2,$3,$4,$5::text,$6,now(),'discarded',$7,$8,$5::text::uuid,$9)`,
      [
        sourceId,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
        input.threadId,
        input.command,
        ownerId,
        cedarRelayConversation,
        request,
      ],
    );
    if (input.command === 'react') {
      if (!input.target || input.reaction === undefined) return;
      await setCedarReaction(client, input.threadId, input.target, input.reaction);
      return { afterCommit: async () => options.refresh?.() };
    }
    if (input.command === 'memory' || input.command === 'usage') {
      if (!compose) throw new Error('Channel reports unavailable.');
      const report = await compose(client, input.threadId);
      await saveReply(client, sourceId, input.threadId, {
        text: input.command === 'memory' ? 'Memory report' : 'Usage report',
        attachments: report.attachments,
      });
      return { afterCommit: undefined };
    }
    const reply = await task(
      client,
      input.command,
      input.target,
      Boolean(input.target),
      cedarRelayConversation,
    );
    for (const message of reply.replies) {
      await saveReply(client, sourceId, reply.threadId, {
        text: cedarTaskReply(message),
        replyToMessageId: message.replyToMessageId,
      });
    }
    return { afterCommit: reply.afterCommit };
  }

  async function cedarQuestions(
    client: PoolClient,
    threadId: string,
    messageId: string | null = null,
  ) {
    const { rows } = await client.query<{
      message_id: string;
      turn_id: string;
      chat_cleared_at: string | null;
      text: string;
      answer_choices: unknown;
      question_delivery: string;
    }>(
      `SELECT m.id AS message_id,u.id AS turn_id,${chatClearMarkerSql} AS chat_cleared_at,
         m.text,m.answer_choices,o.question_delivery
       FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=$1
       JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id AND m.thread_id=i.conversation_thread_id
       JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
       JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
       WHERE i.provider=$2 AND i.account_id=$3 AND i.sender_id=$4 AND i.thread_id=$5
         AND i.state='submitted' AND u.channel=$6 AND m.thread_id=$5::uuid AND th.archived_at IS NULL
         AND o.state='sent' AND o.question_delivery IS NOT NULL AND o.provider_message_ids=ARRAY[m.id::text]
         AND m.role='assistant' AND m.hidden_at IS NULL
         AND NOT starts_with(COALESCE(m.stream_id,''),'private-handoff:')
         AND (m.attachments='[]'::jsonb OR (jsonb_array_length(m.attachments)=1
           AND m.attachments->0->>'source'='spoken-question'
           AND m.attachments->0->>'id'=ANY(o.attachment_delivery::text[])))
         AND m.presentation IS NULL AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
         AND u.status='waiting' AND u.waiting_reason='question' AND u.handoff_browser_id IS NULL
         AND m.id=(SELECT q.id FROM messages q WHERE q.turn_id=u.id AND q.owner_id=u.owner_id
           AND q.role='assistant' ORDER BY q.created_at DESC,q.id DESC LIMIT 1)
         AND NOT ${laterSupersedingTurnSql}
         AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.owner_id=$1 AND a.confirmation_message_id=m.id)
         AND NOT EXISTS (SELECT 1 FROM card_interactions ci LEFT JOIN tasks task
           ON task.id=ci.task_id AND task.owner_id=ci.owner_id
           WHERE ci.owner_id=$1 AND ci.message_id=m.id
             AND (ci.status<>'open' OR ci.valid_until<=now() OR ci.task_revision<>task.revision))
         AND ($7::uuid IS NULL OR m.id=$7)
       ORDER BY m.created_at DESC,m.id DESC LIMIT 4`,
      [
        ownerId,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
        threadId,
        cedarRelayConversation,
        messageId,
      ],
    );
    return rows.flatMap((row) => {
      const question = cedarQuestion(row.text, row.answer_choices);
      if (!question || question.digest !== row.question_delivery) return [];
      return [
        {
          card: {
            messageId: row.message_id,
            threadId,
            chatClearedAt: row.chat_cleared_at,
            ...question,
          },
          turnId: row.turn_id,
        },
      ];
    });
  }

  async function recordCedarAnswer(
    client: PoolClient,
    threadId: string,
    submitted: CedarQuestionAnswer,
    signal: AbortSignal,
  ) {
    const accept = options.acceptQuestion;
    const [offered] = await cedarQuestions(client, threadId, submitted.messageId);
    if (
      !accept ||
      !offered ||
      offered.card.chatClearedAt !== submitted.chatClearedAt ||
      offered.card.digest !== submitted.digest ||
      !permitsMessage(cedarRelayIdentity, true)
    )
      return false;
    const choices = offered.card.choices;
    const { answer } = submitted;
    let text: string;
    let questionAnswer: QuestionAnswer | undefined;
    if ('choiceIds' in answer) {
      const ids = new Set(answer.choiceIds);
      const selected = choices?.options.filter(({ id }) => ids.has(id));
      if (
        !choices ||
        !selected ||
        ids.size !== answer.choiceIds.length ||
        selected.length !== ids.size ||
        (!choices.multiple && ids.size !== 1)
      )
        return false;
      text = choiceAnswerText(selected);
      questionAnswer = { choiceIds: selected.map(({ id }) => id) };
    } else {
      text = answer.text;
      if (
        labeledVerificationCode(text) ||
        codeBearingPaymentReply(text) ||
        ((securityCodeIn(text) || classifyVerificationReply(text).kind !== 'ordinary') &&
          ((await options.privateInputPendingInThread?.(threadId, client)) ?? true))
      )
        return 'private_answer' as const;
      if (choices) questionAnswer = { custom: true };
    }
    const reaction = 'text' in answer && isMessageReaction(text) ? text : undefined;
    const sourceId = `${reaction ? cedarQuestionReactionPrefix : 'cedar-question:'}${submitted.messageId}`;
    const messageId = randomUUID();
    signal.throwIfAborted();
    const turnId = await accept(client, {
      threadId,
      turnId: offered.turnId,
      sourceId,
      channel: cedarRelayConversation,
      messageId,
      replyToMessageId: submitted.messageId,
      text,
      questionAnswer,
      stopSignal: signal,
    });
    await client.query(
      `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,
         message_id,state,turn_id,owner_id,channel,conversation_thread_id)
       VALUES($1,$2,$3,$4,$5::text,$6,now(),$7,'submitted',$8,$9,$10,$5::text::uuid)`,
      [
        sourceId,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
        threadId,
        text,
        messageId,
        turnId,
        ownerId,
        cedarRelayConversation,
      ],
    );
    if (reaction) await setCedarReaction(client, threadId, submitted.messageId, reaction);
    return true;
  }

  async function cedarReviewCards(
    client: PoolClient,
    threadId: string,
    messageId: string | null,
    {
      send,
      deletes,
      calendar,
      calendarRename,
      gmailTrash,
      gmailLabels,
      gmailPriority,
      calendarReschedule,
      calendarCreate,
      calendarDetails,
      schedulePause,
    }: {
      send: boolean;
      deletes: boolean;
      calendar: boolean;
      calendarRename: boolean;
      gmailTrash: boolean;
      gmailLabels: boolean;
      gmailPriority: boolean;
      calendarReschedule: boolean;
      calendarCreate: boolean;
      calendarDetails: boolean;
      schedulePause: boolean;
    },
  ) {
    const { rows } = await client.query<CedarApprovalRow>(
      `SELECT a.id AS approval_id,m.id AS message_id,m.thread_id,${chatClearMarkerSql} AS chat_cleared_at,
         a.action,a.args,a.details,a.expected_revision,a.instruction_change FROM channel_outbox o
       JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=$1
       JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id AND m.thread_id=i.conversation_thread_id
       JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
       JOIN approvals a ON a.confirmation_message_id=m.id AND a.owner_id=m.owner_id
         AND a.thread_id=m.thread_id AND a.turn_id=m.turn_id
       JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
       WHERE i.provider=$2 AND i.account_id=$3 AND i.sender_id=$4 AND i.thread_id=$5
         AND i.state='submitted' AND u.channel=$6 AND m.thread_id=$5::uuid AND th.archived_at IS NULL
         AND o.state='sent' AND o.approval_delivery='buttons' AND o.provider_message_ids=ARRAY[m.id::text]
         AND m.role='assistant' AND m.hidden_at IS NULL AND m.attachments='[]'::jsonb
         AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity') AND a.status='pending'
         AND u.status IN ('running','waiting') AND u.handoff_browser_id IS NULL
         AND ($7::uuid IS NULL OR m.id=$7)
         AND a.action=ANY($8::text[])
         AND (a.action<>$9 OR a.args ? 'rsvp_response' OR $10::boolean)
         AND (a.action<>$11 OR $12::boolean OR NOT (
           COALESCE(a.args->'add_label_ids','[]'::jsonb) ?| $13::text[]
           OR COALESCE(a.args->'remove_label_ids','[]'::jsonb) ?| $13::text[]
         ))
         AND (a.action<>$9 OR $14::boolean OR NOT (
           a.args ?| ARRAY['start_time','end_time','timezone']
         ))
         AND (a.action<>$15 OR a.details @> '{"verifiedCalendarCreation":true}'::jsonb)
         AND (a.action<>$9 OR NOT (a.args ?| ARRAY['description','location'])
           OR ($16::boolean AND a.details ? 'verifiedCalendarDetail'))
       ORDER BY m.created_at DESC,m.id DESC LIMIT 20`,
      [
        ownerId,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
        threadId,
        cedarRelayConversation,
        messageId,
        [
          cedarDraftAction,
          ...(schedulePause ? cedarSchedulePauseActions : []),
          ...(send ? [cedarSendAction] : []),
          ...(deletes ? [cedarDeleteMessageAction, cedarDeleteDraftAction] : []),
          ...(calendar ? [cedarCalendarDeleteAction, cedarCalendarPatchAction] : []),
          ...(gmailTrash ? [cedarGmailTrashAction, cedarGmailRestoreAction] : []),
          ...(gmailLabels ? [cedarGmailLabelAction] : []),
          ...(calendarCreate ? [cedarCalendarCreateAction] : []),
        ],
        cedarCalendarPatchAction,
        calendarRename,
        cedarGmailLabelAction,
        gmailPriority,
        gmailPriorityLabels,
        calendarReschedule,
        cedarCalendarCreateAction,
        calendarDetails,
      ],
    );
    const cards = [];
    for (const row of rows) {
      const schedule = cedarSchedulePauseReview(row);
      if (schedule) {
        const target = schedule.scheduleTarget;
        const current = await client.query(
          'SELECT 1 FROM schedules WHERE id=$1 AND owner_id=$2 AND enabled AND revision=$3 AND title=$4 FOR SHARE SKIP LOCKED',
          [target.id, ownerId, target.revision, schedule.subject],
        );
        if (current.rowCount && row.instruction_change) {
          try {
            await validateInstructionChange(client, ownerId, row.instruction_change);
            cards.push(schedule);
          } catch (error) {
            if (!(error instanceof Error && 'notRun' in error && error.notRun === true))
              throw error;
          }
        }
        if (cards.length === 4) break;
        continue;
      }
      const review = cedarApprovalReview(row);
      if (
        !review ||
        !options.cedarApprovalBinding ||
        (await options.cedarApprovalBinding(review.connectionId, client)) !== review.verifiedBinding
      )
        continue;
      cards.push(review.card);
      if (cards.length === 4) break;
    }
    return cards;
  }

  async function acceptApproval(
    input: InboundApproval,
    channelId: string,
    decision?: CedarDecision,
  ) {
    if (input.channelId !== channelId || typeof input.approved !== 'boolean') return;
    const identity = {
      provider: channelId,
      account_id: input.accountId,
      sender_id: input.senderId,
      thread_id: input.threadId,
    };
    const stop = options.stopSignal?.();
    const signal = stop ? AbortSignal.any([receiving.signal, stop]) : receiving.signal;
    const messageAccepted = options.messageAccepted?.();
    const active = () =>
      !signal.aborted &&
      !options.admission?.paused &&
      !options.admission?.closed &&
      permitted(identity) &&
      supportsButton(channelId, 'supportsApprovalButtons');
    const relay = conversationChannel(identity) === cedarRelayConversation;
    const record = relay && !decision ? undefined : options.acceptApproval;
    let result: TapResult = 'unavailable';
    if (record && active()) {
      result = await transaction<TapResult>(
        async (client) => {
          const route = [ownerId, input.accountId, input.senderId, input.threadId];
          const { rows } = await client.query<{ message_id: string; state: 'sent' | 'sending' }>(
            `SELECT o.message_id,o.state FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id
           WHERE i.owner_id=$1 AND i.provider=$6 AND i.account_id=$2
             AND i.sender_id=$3 AND i.thread_id=$4
             AND ((o.state='sent' AND o.approval_delivery='buttons' AND o.provider_message_ids=ARRAY[$5::text])
               OR (o.state='sending' AND EXISTS (SELECT 1 FROM approvals a
                 WHERE a.confirmation_message_id=o.message_id AND a.owner_id=$1 AND a.status='pending')))
           ORDER BY (o.state='sent') DESC LIMIT 1`,
            [...route, input.messageId, channelId],
          );
          const target = rows[0];
          if (!target) return 'unavailable';
          if (target.state === 'sending') return 'retry';
          const current = await options.activeThread?.(client);
          const approval = await pendingChannelApproval(client, target.message_id);
          if (!active()) return 'unavailable';
          if (!approval) {
            if (channelId !== 'telegram') return 'unavailable';
            return (
              (await settledTelegramApproval(client, target.message_id, current?.id)) ??
              'unavailable'
            );
          }
          if (current && current.id !== approval.thread_id) return 'unavailable';
          if (relay && decision) {
            if (!current || current.id !== decision.threadId) return 'unavailable';
            const [card] = await cedarReviewCards(client, current.id, target.message_id, {
              send: true,
              deletes: true,
              calendar: true,
              calendarRename: true,
              gmailTrash: true,
              gmailLabels: true,
              gmailPriority: true,
              calendarReschedule: true,
              calendarCreate: true,
              calendarDetails: true,
              schedulePause: true,
            });
            if (
              !card ||
              card.approvalId !== decision.approvalId ||
              approval.approval_id !== decision.approvalId ||
              card.chatClearedAt !== decision.chatClearedAt ||
              card.digest !== decision.digest ||
              !active()
            )
              return 'unavailable';
          }
          const earlier = await client.query(
            `SELECT 1 FROM channel_inbox WHERE owner_id=$1 AND provider=$5 AND account_id=$2
           AND sender_id=$3 AND thread_id=$4 AND state IN ('pending','pending_explicit') LIMIT 1`,
            [...route, channelId],
          );
          if (earlier.rowCount) return 'retry';
          await record(client, {
            threadId: approval.thread_id,
            messageId: target.message_id,
            approvalId: approval.approval_id,
            channel: conversationChannel(identity),
            approved: input.approved,
            label:
              approval.title && approval.decline
                ? input.approved
                  ? approval.title
                  : approval.decline
                : undefined,
            stopSignal: stop,
          });
          if (relay && decision)
            await setCedarReaction(
              client,
              approval.thread_id,
              target.message_id,
              input.approved ? '👍' : '👎',
            );
          return 'recorded';
        },
        pool,
        signal,
      ).catch((cause: unknown) => {
        if (signal.aborted) return 'unavailable' as const;
        if (
          cause &&
          typeof cause === 'object' &&
          'statusCode' in cause &&
          (cause.statusCode === 404 || cause.statusCode === 409)
        )
          return 'unavailable' as const;
        throw cause;
      });
    }
    if (result === 'recorded') {
      try {
        messageAccepted?.(channelId);
      } catch {}
      options.refresh?.();
    }
    await input.acknowledge(result).catch((cause: unknown) => {
      logFailure('channel_approval_acknowledgement_failed', cause);
    });
  }

  async function hiddenReplyTarget(database: Pool | PoolClient, messageId: string) {
    const result = await database.query<{ text: string }>(
      'SELECT text FROM messages WHERE id=$1 AND owner_id=$2 AND hidden_at IS NOT NULL',
      [messageId, ownerId],
    );
    return result.rows[0];
  }

  async function acceptMessage(
    message: InboundMessage | InboundNewMessage,
    channelId: string,
    explicit = false,
    relayRequest = false,
  ) {
    const receiveSignal = receiving.signal;
    const stop = explicit ? options.stopSignal?.() : undefined;
    const intakeSignal = stop ? AbortSignal.any([receiveSignal, stop]) : receiveSignal;
    const parsed = messageSchema.safeParse(message);
    const dropped = (reason: string) =>
      logRepeatedFailure('channel_inbound_dropped', `${channelId}:${reason}`, undefined, {
        provider: channelId,
        reason,
      });
    if (!parsed.success || parsed.data.channelId !== channelId) return dropped('invalid_message');
    const { accountId, senderId, messageId, threadId, sentAt, replyToMessageId, newMessage } =
      parsed.data;
    let { text } = parsed.data;
    const identity = { provider: channelId, account_id: accountId, sender_id: senderId };
    if (closed || replacing) return;
    if (!permitted(identity)) return dropped('not_linked');
    if (Boolean(newMessage) !== explicit || !permitsMessage(identity, explicit))
      return dropped('message_not_permitted');
    let media: Awaited<ReturnType<ChannelMedia['prepare']>> | undefined;
    try {
      const sourceId = `channel:${channelId}:${accountId}:${messageId}`;
      if (newMessage) {
        if (!options.submitNewMessage || !options.activeThread)
          return dropped('explicit_submission_unavailable');
        if (
          !text ||
          sourceId.length > 500 ||
          replyToMessageId ||
          parsed.data.attachments?.length ||
          ((newMessage.replyToMessageId || newMessage.taskReplyId) && !relayRequest)
        )
          return dropped('invalid_explicit_message');
        const channel = conversationChannel(identity);
        const verification = classifyVerificationReply(text).kind;
        const taskAccepted = newMessage.taskReplyId ? options.messageAccepted?.() : undefined;
        const outcome = await transaction(
          async (client) => {
            const current = await options.activeThread!(client);
            if (current.id !== newMessage.threadId || !permitsMessage(identity, true)) return;
            if (
              relayRequest &&
              !(
                await client.query(
                  `SELECT 1 FROM threads WHERE id=$1 AND owner_id=$2
                   AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $3::text
                   AND NOT EXISTS (
                     SELECT 1 FROM messages m WHERE m.id=$4 AND NOT EXISTS (
                       SELECT 1 FROM channel_inbox i
                       WHERE i.owner_id=$2 AND i.source_id=$5 AND i.message_id=m.id
                     )
                   )`,
                  [current.id, ownerId, newMessage.chatClearedAt, messageId, sourceId],
                )
              ).rowCount
            )
              return;
            if (
              !newMessage.taskReplyId &&
              newMessage.replyToMessageId &&
              !(await options.canReply?.(client, current.id, newMessage.replyToMessageId))
            )
              return;
            intakeSignal.throwIfAborted();
            const privateInput =
              verification === 'code' ||
              securityCodeIn(text) ||
              labeledVerificationCode(text) ||
              ((verification !== 'ordinary' || codeBearingPaymentReply(text)) &&
                (relayRequest
                  ? ((await options.privateInputPendingInThread?.(current.id, client)) ?? true)
                  : await options.verificationPending?.(channel, client)));
            if (privateInput) {
              await replyWithoutTurn(
                client,
                { ...identity, sourceId, threadId, sentAt, text: '' },
                () => ({ text: 'Enter verification codes in Nod to continue securely.' }),
              );
              return 'private';
            }
            const inserted = await client.query(
              `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,
                 received_at,message_id,state,owner_id,channel,conversation_thread_id,new_message)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending_explicit',$9,$10,$11,$12)
             ON CONFLICT(source_id) DO NOTHING RETURNING message_id`,
              [
                sourceId,
                channelId,
                accountId,
                senderId,
                threadId,
                text,
                sentAt,
                relayRequest ? messageId : inboundMessageId(ownerId, sourceId),
                ownerId,
                channel,
                newMessage.threadId,
                JSON.stringify(newMessage),
              ],
            );
            intakeSignal.throwIfAborted();
            if (newMessage.taskReplyId && inserted.rowCount) {
              const turnId = await options.submitNewMessage!(client, {
                ...newMessage,
                text,
                sourceId,
                channel,
                messageId,
                signal: intakeSignal,
              });
              intakeSignal.throwIfAborted();
              if (!permitsMessage(identity, true))
                throw new Error('Channel configuration changed.');
              await client.query(
                'UPDATE channel_inbox SET state=$3,turn_id=$4 WHERE owner_id=$1 AND source_id=$2',
                [ownerId, sourceId, turnId ? 'submitted' : 'discarded', turnId],
              );
              if (turnId) return 'task';
            }
          },
          pool,
          intakeSignal,
        ).catch((cause: unknown) => {
          if (!intakeSignal.aborted) throw cause;
        });
        if (outcome) options.refresh?.();
        if (outcome === 'task') taskAccepted?.(channelId);
        return;
      }
      const recorded = (
        await pool.query('SELECT state FROM channel_inbox WHERE source_id=$1 AND owner_id=$2', [
          sourceId,
          ownerId,
        ])
      ).rows[0];
      const hasMedia = Boolean(parsed.data.attachments?.length);
      const modelMissingAtIntake = hasMedia && options.modelConfigured?.() === false;
      if (recorded && hasMedia) return;
      const mediaThreadId = hasMedia
        ? (await transaction(async (client) => options.activeThread?.(client), pool))?.id
        : undefined;
      async function currentConversation(client: PoolClient) {
        if (!mediaThreadId || (await options.activeThread?.(client))?.id === mediaThreadId)
          return true;
        await client.query(
          `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,state,owner_id,channel,conversation_thread_id)
           VALUES($1,$2,$3,$4,$5,'',$6,'discarded',$7,$8,$9) ON CONFLICT(source_id) DO NOTHING`,
          [
            sourceId,
            channelId,
            accountId,
            senderId,
            threadId,
            sentAt,
            ownerId,
            conversationChannel(identity),
            mediaThreadId,
          ],
        );
        return false;
      }
      if (closed || replacing || receiveSignal.aborted || !permitted(identity)) return;
      const requestModelSetup = async () => {
        await transaction(async (client) => {
          if (!(await currentConversation(client))) return;
          await replyWithoutTurn(
            client,
            { ...identity, sourceId, threadId, sentAt, text: '' },
            () => ({
              text: `Connect a model service and choose a model in ${appPages['/settings/models']}.`,
            }),
          );
        }, pool);
        options.refresh?.();
      };
      if (
        hasMedia &&
        modelMissingAtIntake &&
        !(
          parsed.data.attachments?.some((file) => file.voice) &&
          (await options.verificationPending?.(conversationChannel(identity)))
        )
      ) {
        await requestModelSetup();
        return;
      }
      if (hasMedia) {
        try {
          if (!options.media) throw new ChannelMediaFailure('unavailable');
          media = await options.media.prepare(
            parsed.data.attachments!,
            AbortSignal.any([receiveSignal, AbortSignal.timeout(120_000)]),
            async () => {
              if (!(await transaction(currentConversation, pool)))
                throw new ChannelMediaFailure('unavailable');
            },
          );
          text = [text, media.text].filter(Boolean).join('\n\n');
          if (text.length > 100_000) throw new ChannelMediaFailure('text_too_long');
        } catch (error) {
          if (closed || replacing || receiveSignal.aborted || !permitted(identity)) return;
          if (error instanceof ChannelMediaFailure && error.cause)
            logFailure('channel_attachment_unavailable', error.cause);
          if (modelMissingAtIntake || options.modelConfigured?.() === false) {
            await requestModelSetup();
            return;
          }
          const caption =
            classifyVerificationReply(parsed.data.text).kind === 'ordinary' &&
            !securityCodeIn(parsed.data.text)
              ? languageText(parsed.data.text)
              : '';
          await transaction(async (client) => {
            if (!(await currentConversation(client))) return;
            return replyWithoutTurn(
              client,
              { ...identity, sourceId, threadId, sentAt, text: '' },
              () => ({
                text: '',
                presentation: {
                  kind: 'media_failure',
                  ...(caption
                    ? { languageMessage: { at: sentAt.toISOString(), text: caption } }
                    : {}),
                  reason: error instanceof ChannelMediaFailure ? error.reason : 'unavailable',
                  ...(error instanceof ChannelMediaFailure && error.fileLimitMb
                    ? { fileLimitMb: error.fileLimitMb }
                    : {}),
                },
              }),
            );
          }, pool);
          options.refresh?.();
          return;
        }
      }
      const verificationReply =
        classifyVerificationReply(text).kind !== 'ordinary' || Boolean(securityCodeIn(text));
      if (
        recorded &&
        (recorded.state === 'discarded' || !verificationReply || !options.acceptVerification)
      )
        return;
      const acceptedMessageId = inboundMessageId(ownerId, sourceId);
      let verification: Awaited<ReturnType<NonNullable<ChannelOptions['acceptVerification']>>>;
      let ordinaryPersisted = false;
      const persist = async (database: PoolClient, strict = true) => {
        if (closed || replacing || receiveSignal.aborted || !permitted(identity)) {
          if (!strict) return false;
          throw new Error('Channel configuration changed.');
        }
        if (!(await currentConversation(database))) return true;
        let attachments: Artifact[] = [];
        let conversationThreadId: string | undefined;
        if (media && !verification) {
          await database.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [sourceId]);
          if (
            (
              await database.query(
                'SELECT 1 FROM channel_inbox WHERE source_id=$1 AND owner_id=$2',
                [sourceId, ownerId],
              )
            ).rowCount
          )
            return true;
          conversationThreadId = mediaThreadId;
          attachments = await media.save(database, mediaThreadId);
        }
        if (verification?.turnId && media?.usageIds.length)
          await options.attributeMediaUsage?.(database, media.usageIds, verification.turnId);
        await database.query(
          `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,message_id,state,turn_id,owner_id,channel,provider_reply_id,attachments,conversation_thread_id,media_usage_ids)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT(source_id) DO NOTHING`,
          [
            sourceId,
            channelId,
            accountId,
            senderId,
            threadId,
            verification ? (verification.messageText ?? '') : text,
            sentAt,
            acceptedMessageId,
            verification ? 'submitted' : 'pending',
            verification?.turnId ?? null,
            ownerId,
            conversationChannel(identity),
            replyToMessageId ?? null,
            JSON.stringify(attachments),
            conversationThreadId ?? null,
            media?.usageIds ?? [],
          ],
        );
        if (strict && (closed || replacing || receiveSignal.aborted || !permitted(identity)))
          throw new Error('Channel configuration changed.');
        return true;
      };
      const commandReply = options.commandReply;
      const command = replyCommand.exec(text.trim())?.[1]?.toLowerCase();
      if (command && commandReply && !hasMedia) {
        const name = command === 'usage' ? 'usage' : 'memory';
        if (closed || replacing || receiveSignal.aborted || !permitted(identity))
          throw new Error('Channel configuration changed.');
        const existing = await pool.query(
          'SELECT 1 FROM channel_inbox WHERE source_id=$1 AND owner_id=$2',
          [sourceId, ownerId],
        );
        if (!existing.rowCount) {
          const compose = await commandReply(name);
          await transaction(
            (client) =>
              replyWithoutTurn(
                client,
                { ...identity, sourceId, threadId, sentAt, text },
                (thread) => compose(client, thread),
              ),
            pool,
          );
        }
        options.refresh?.();
        void drain();
        return;
      }
      if (verificationReply && options.acceptVerification) {
        try {
          const target = replyToMessageId
            ? await nativeReply(identity, threadId, replyToMessageId)
            : undefined;
          if (replyToMessageId && !target)
            throw Object.assign(new Error('The verification reply is unavailable.'), {
              statusCode: 409,
            });
          verification = await options.acceptVerification(text, {
            clientMessageId: acceptedMessageId,
            channel: conversationChannel(identity),
            ...(mediaThreadId ? { threadId: mediaThreadId } : {}),
            ...(target ? { replyToMessageId: target } : {}),
            ...(recorded ? { receiptOnly: true } : {}),
            persistOrdinary: async (client) => {
              if (
                recorded ||
                (hasMedia && (modelMissingAtIntake || options.modelConfigured?.() === false))
              )
                return;
              await persist(client);
              ordinaryPersisted = true;
            },
          });
        } catch (cause) {
          const conflict =
            cause instanceof Error && 'statusCode' in cause && cause.statusCode === 409;
          if (!conflict) throw cause;
          if (recorded) return;
          if (hasMedia && (modelMissingAtIntake || options.modelConfigured?.() === false)) {
            await requestModelSetup();
            return;
          }
          await transaction(async (client) => {
            if (!(await currentConversation(client))) return;
            return replyWithoutTurn(
              client,
              { ...identity, sourceId, threadId, sentAt, text: '' },
              () => ({ text: '', presentation: { kind: 'verification_refused' } }),
            );
          }, pool);
          return;
        }
      }
      if (recorded) return;
      if (
        !verification &&
        !ordinaryPersisted &&
        hasMedia &&
        (modelMissingAtIntake || options.modelConfigured?.() === false)
      ) {
        await requestModelSetup();
        return;
      }
      if (!ordinaryPersisted) await transaction(persist, pool);
    } catch (cause) {
      logFailure('channel_accept_failed', cause);
      throw Object.assign(new Error('Channel processing is temporarily unavailable. Try again.'), {
        statusCode: 503,
      });
    } finally {
      await media?.dispose().catch((error) => logFailure('channel_media_cleanup_failed', error));
    }
  }

  async function completePairing(request: ChannelPairingRequest) {
    if (closed || !options.pair) return;
    const current = transport;
    try {
      if (!(await options.pair(request, receiving.signal))) return;
    } catch (cause) {
      logFailure('channel_pairing_failed', cause);
      throw Object.assign(new Error('Channel processing is temporarily unavailable. Try again.'), {
        statusCode: 503,
      });
    }
    if (closed || replacing || transport !== current) return;
    transport.link?.(request);
    updateConfiguration();
    await announcePairing(request).catch((cause) =>
      logFailure('channel_pairing_notice_failed', cause),
    );
  }

  async function announcePairing(request: ChannelPairingRequest) {
    const identity = {
      provider: request.channelId,
      account_id: request.accountId,
      sender_id: request.senderId,
    };
    await transaction(
      (client) =>
        replyWithoutTurn(
          client,
          {
            ...identity,
            sourceId: `channel:${request.channelId}:${request.accountId}:${request.messageId}`,
            threadId: request.threadId,
            sentAt: request.sentAt,
            text: '',
          },
          () => ({ text: '', presentation: { kind: 'paired', channel: request.channelId } }),
        ),
      pool,
    );
    void drain();
  }

  async function submitExplicitInbox(pending: InboxRow) {
    const cycle = receiving.signal;
    const stop = options.stopSignal?.();
    const signal = stop ? AbortSignal.any([cycle, stop]) : cycle;
    const submit = options.submitNewMessage;
    const activeThread = options.activeThread;
    const messageAccepted = options.messageAccepted?.();
    const accepted = await transaction(
      async (client) => {
        const current = await activeThread?.(client);
        const { rows } = await client.query<InboxRow>(
          `SELECT * FROM channel_inbox WHERE owner_id=$1 AND source_id=$2
         AND state='pending_explicit' FOR UPDATE SKIP LOCKED`,
          [ownerId, pending.source_id],
        );
        const row = rows[0];
        if (!row) return undefined;
        const context = newMessageSchema.safeParse(row.new_message);
        if (
          !submit ||
          !context.success ||
          current?.id !== context.data.threadId ||
          !row.message_id ||
          !permitsMessage(row, true) ||
          signal.aborted
        ) {
          await client.query(
            "UPDATE channel_inbox SET state='discarded' WHERE owner_id=$1 AND source_id=$2",
            [ownerId, row.source_id],
          );
          return false;
        }
        const turnId = await submit(client, {
          ...context.data,
          text: row.text,
          sourceId: row.source_id,
          channel: conversationChannel(row),
          messageId: row.message_id,
          signal,
        });
        signal.throwIfAborted();
        if (!permitsMessage(row, true)) throw new Error('Channel configuration changed.');
        await client.query(
          'UPDATE channel_inbox SET state=$3,turn_id=$4 WHERE owner_id=$1 AND source_id=$2',
          [ownerId, row.source_id, turnId ? 'submitted' : 'discarded', turnId],
        );
        return Boolean(turnId);
      },
      pool,
      signal,
    ).catch(async (cause: unknown) => {
      if (!stop?.aborted) throw cause;
      await pool.query(
        "UPDATE channel_inbox SET state='discarded' WHERE owner_id=$1 AND source_id=$2 AND state='pending_explicit'",
        [ownerId, pending.source_id],
      );
      return false;
    });
    if (accepted) {
      options.refresh?.();
      messageAccepted?.(pending.provider);
    }
    return accepted !== undefined;
  }

  async function inboxStep() {
    if (closed || replacing) return false;
    const pending = (
      await pool.query<InboxRow>(
        "SELECT * FROM channel_inbox WHERE state IN ('pending','pending_explicit') AND owner_id=$1 ORDER BY created_at LIMIT 1",
        [ownerId],
      )
    ).rows[0];
    if (!pending) return false;
    if (pending.state === 'pending_explicit') return submitExplicitInbox(pending);
    const stopSignal = options.stopSignal?.();
    const messageAccepted = options.messageAccepted?.();
    const channel = conversationChannel(pending);
    if (closed || replacing) return false;
    const permittedBeforeAnswer = permitsMessage(pending, false);
    const replyToMessageId = pending.provider_reply_id
      ? await nativeReply(pending, pending.thread_id, pending.provider_reply_id)
      : undefined;
    const hiddenBeforeAnswer = replyToMessageId
      ? await hiddenReplyTarget(pool, replyToMessageId)
      : undefined;
    const retiredBeforeAnswer =
      hiddenBeforeAnswer && replyToMessageId && options.isRetirableScheduleConfirmation
        ? await options.isRetirableScheduleConfirmation(replyToMessageId)
        : false;
    const command =
      !pending.attachments?.length && options.taskCommand
        ? (taskCommand.exec(pending.text.trim())?.[1]?.toLowerCase() as
            'tasks' | 'status' | 'stop' | 'clear' | undefined)
        : undefined;
    const retiredAnswer =
      permittedBeforeAnswer && retiredBeforeAnswer && hiddenBeforeAnswer && !command
        ? ((await options
            .classifyRetiredReply?.(pending.text, hiddenBeforeAnswer.text)
            .catch(() => 'uncertain' as const)) ?? 'uncertain')
        : undefined;
    const answer =
      !permittedBeforeAnswer ||
      hiddenBeforeAnswer ||
      command ||
      pending.attachments?.length ||
      (pending.provider_reply_id && !replyToMessageId)
        ? undefined
        : await options.answer?.(pending.text, channel, replyToMessageId).catch(() => undefined);
    let afterCommit: (() => Promise<void>) | undefined;
    const replyTargetChanged = Symbol('reply target changed');
    const submitted = await transaction(async (client) => {
      const result = await client.query<InboxRow>(
        "SELECT * FROM channel_inbox WHERE state='pending' AND source_id=$1 AND owner_id=$2 FOR UPDATE SKIP LOCKED",
        [pending.source_id, ownerId],
      );
      const row = result.rows[0];
      if (!row) return;
      const currentThread = row.conversation_thread_id
        ? await options.activeThread?.(client)
        : undefined;
      if (
        !permitsMessage(row, false) ||
        (row.conversation_thread_id && currentThread?.id !== row.conversation_thread_id)
      ) {
        await client.query(
          "UPDATE channel_inbox SET state='discarded' WHERE source_id=$1 AND owner_id=$2",
          [row.source_id, ownerId],
        );
        return false;
      }
      const hiddenNow = replyToMessageId
        ? await hiddenReplyTarget(client, replyToMessageId)
        : undefined;
      if (Boolean(hiddenNow) !== Boolean(hiddenBeforeAnswer)) throw replyTargetChanged;
      if (hiddenNow && retiredBeforeAnswer && !command && retiredAnswer === 'uncertain') {
        const threadId =
          currentThread?.id ??
          (options.activeThread
            ? (await options.activeThread(client)).id
            : ((
                await client.query(
                  'SELECT id FROM threads WHERE owner_id=$1 AND archived_at IS NULL',
                  [ownerId],
                )
              ).rows[0]?.id ?? null));
        await saveReply(client, row.source_id, threadId, {
          text: 'That confirmation has expired. Please send your request again as a new message.',
        });
        await client.query(
          "UPDATE channel_inbox SET state='submitted',channel=$3 WHERE source_id=$1 AND owner_id=$2",
          [row.source_id, ownerId, channel],
        );
        return true;
      }
      if (hiddenNow && (!retiredBeforeAnswer || (!command && retiredAnswer !== 'new'))) {
        await client.query(
          "UPDATE channel_inbox SET state='discarded' WHERE source_id=$1 AND owner_id=$2",
          [row.source_id, ownerId],
        );
        return true;
      }
      if (command) {
        if (replyToMessageId) {
          const target = await client.query(
            'SELECT hidden_at FROM messages WHERE id=$1 AND owner_id=$2 FOR SHARE',
            [replyToMessageId, ownerId],
          );
          if (target.rows[0]?.hidden_at && !retiredBeforeAnswer) throw replyTargetChanged;
        }
        const reply = await options.taskCommand!(
          client,
          command,
          retiredBeforeAnswer ? undefined : replyToMessageId,
          retiredBeforeAnswer ? command === 'stop' : Boolean(row.provider_reply_id),
          channel,
        );
        for (const message of reply.replies)
          await saveReply(client, row.source_id, reply.threadId, message);
        await client.query(
          "UPDATE channel_inbox SET state='submitted',channel=$3 WHERE source_id=$1 AND owner_id=$2",
          [row.source_id, ownerId, channel],
        );
        afterCommit = reply.afterCommit;
        return true;
      }
      const messageId = row.message_id ?? randomUUID();
      let inserted = false;
      const turnId = await options.submit(
        row.text,
        row.source_id,
        client,
        channel,
        messageId,
        retiredBeforeAnswer ? undefined : answer,
        retiredBeforeAnswer ? undefined : replyToMessageId,
        row.attachments ?? [],
        () => {
          inserted = true;
        },
        stopSignal,
      );
      await options.attributeMediaUsage?.(client, row.media_usage_ids ?? [], turnId);
      await client.query(
        "UPDATE channel_inbox SET state='submitted',turn_id=$2,message_id=$3,channel=$5 WHERE source_id=$1 AND owner_id=$4",
        [row.source_id, turnId, messageId, ownerId, channel],
      );
      return { acceptedChannel: inserted ? row.provider : undefined };
    }, pool).catch(async (cause) => {
      if (cause === replyTargetChanged) return true;
      if (
        retiredBeforeAnswer ||
        !replyToMessageId ||
        !(cause instanceof Error) ||
        !('statusCode' in cause) ||
        cause.statusCode !== 404
      )
        throw cause;
      if (!(await hiddenReplyTarget(pool, replyToMessageId))) throw cause;
      return true;
    });
    if (submitted === undefined) return false;
    if (submitted && typeof submitted !== 'boolean' && submitted.acceptedChannel) {
      try {
        messageAccepted?.(submitted.acceptedChannel);
      } catch {}
    }
    await afterCommit?.();
    if (submitted) options.refresh?.();
    return true;
  }

  async function enqueueOutbox() {
    await pool.query(
      `INSERT INTO channel_outbox(message_id,source_id)
      SELECT DISTINCT ON (m.id) m.id,i.source_id FROM messages m
      JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
      JOIN channel_inbox i ON i.channel=u.channel AND i.owner_id=m.owner_id AND i.created_at<=m.created_at
        AND (u.channel_source_id IS NULL OR i.source_id=u.channel_source_id)
      WHERE m.role='assistant' AND m.owner_id=$1 AND m.hidden_at IS NULL AND u.channel<>'web'
        AND (i.state='submitted' OR (i.provider IN ('telegram','whatsapp') AND i.state<>'pending')
           ${
             cedarProactiveEnabled
               ? `OR (u.channel=$2 AND u.channel_source_id=i.source_id AND u.background AND u.source IN ('schedule','event')
             AND ${currentCedarLinkSql('$3')})`
               : ''
           })
        AND (u.channel<>$2 OR u.source NOT IN ('schedule','event')
          ${
            cedarProactiveEnabled
              ? `OR (i.conversation_thread_id=m.thread_id
            AND i.created_at<=u.created_at AND (${cedarRoutingAnchor('$2')} OR (u.channel_source_id=i.source_id AND ${currentCedarLinkSql('$3')})))`
              : ''
          })
        AND NOT EXISTS (SELECT 1 FROM channel_outbox q WHERE q.message_id=m.id)
      ORDER BY m.id,(i.turn_id IS NOT DISTINCT FROM m.turn_id) DESC,i.received_at DESC,i.source_id
      ON CONFLICT(message_id) DO NOTHING`,
      [ownerId, cedarRelayConversation, ...(cedarProactiveEnabled ? [proactiveLinks.ids()] : [])],
    );
    const approvals = Boolean(
      (await pool.query("SELECT to_regclass('approvals') AS name")).rows[0]?.name,
    );
    await pool.query(
      `INSERT INTO channel_outbox(message_id,source_id)
      SELECT DISTINCT ON (m.id) m.id,i.source_id FROM messages m
      JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.channel='web'
      CROSS JOIN LATERAL (SELECT lu.channel FROM messages lm
          JOIN turns lu ON lu.id=lm.turn_id AND lu.owner_id=lm.owner_id
          WHERE lm.owner_id=m.owner_id AND lm.thread_id=m.thread_id AND lm.role='user'
            AND lm.created_at<=m.created_at
            AND lu.channel<>$2
          ORDER BY lm.created_at DESC,lm.id DESC LIMIT 1) owner
      JOIN channel_inbox i ON i.channel=owner.channel AND i.owner_id=m.owner_id AND i.created_at<=m.created_at
      WHERE m.role='assistant' AND m.owner_id=$1 AND m.hidden_at IS NULL AND i.state='submitted'
        AND owner.channel<>'web'
        AND (m.id IN (SELECT q.id FROM turns u CROSS JOIN LATERAL (SELECT q.id FROM messages q
              WHERE q.turn_id=u.id AND q.owner_id=u.owner_id AND q.role='assistant'
              ORDER BY q.created_at DESC,q.id DESC LIMIT 1) q
            WHERE u.owner_id=$1 AND u.thread_id IN (SELECT th.id FROM threads th
                WHERE th.owner_id=$1 AND th.archived_at IS NULL)
              AND u.status='waiting' AND u.waiting_reason='question' AND u.handoff_browser_id IS NULL
              AND u.channel='web' AND NOT ${laterSupersedingTurnSql})${
                approvals
                  ? ` OR m.id IN (SELECT a.confirmation_message_id FROM approvals a
              WHERE a.owner_id=$1 AND a.status='pending')`
                  : ''
              })
        AND NOT EXISTS (SELECT 1 FROM channel_outbox q WHERE q.message_id=m.id)
      ORDER BY m.id,i.received_at DESC,i.source_id
      ON CONFLICT(message_id) DO NOTHING`,
      [ownerId, cedarRelayConversation],
    );
  }

  async function currentMessage(
    row: OutboxRow,
    claimId: string,
    state: 'preparing' | 'sending',
    database: Pool | PoolClient = pool,
  ) {
    const result = await database.query(
      `SELECT 1 FROM messages m JOIN channel_outbox o ON o.message_id=m.id
       ${row.cedar_background ? 'JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=m.owner_id' : ''}
       WHERE m.id=$1 AND m.owner_id=$2 AND m.hidden_at IS NULL AND o.claim_id=$4 AND o.state=$5
       AND m.thread_id IS NOT DISTINCT FROM $3::uuid
       AND (m.answer_choices IS NULL OR ${pendingAnswerChoicesSql})
       ${row.cedar_background ? `AND i.conversation_thread_id=m.thread_id AND (${cedarRoutingAnchor('$6')} OR ${currentCedarLinkSql('$7')})` : ''}
       AND (m.thread_id IS NULL OR EXISTS (
         SELECT 1 FROM threads th WHERE th.id=m.thread_id AND th.owner_id=$2 AND th.archived_at IS NULL FOR SHARE))`,
      [
        row.message_id,
        ownerId,
        row.message_thread_id,
        claimId,
        state,
        ...(row.cedar_background ? [cedarRelayConversation, proactiveLinks.ids()] : []),
      ],
    );
    return Boolean(result.rowCount);
  }

  async function outboxStep() {
    if (closed || replacing) return false;
    updateConfiguration();
    const unavailable = channels
      .filter((channel) => channel.available === false)
      .map((channel) => channel.id);
    const claimId = randomUUID();
    const result = await pool.query<OutboxRow>(
      `WITH claimed AS (
      UPDATE channel_outbox SET state='preparing',claim_id=$2,updated_at=now() WHERE message_id=(
        SELECT o.message_id FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id JOIN messages m ON m.id=o.message_id WHERE o.state='pending' AND i.owner_id=$1 AND m.owner_id=$1 AND NOT(i.provider=ANY($3::text[]))
          AND (i.state<>'proactive_link' OR i.source_id=ANY($5::text[])) ORDER BY m.created_at,m.id FOR UPDATE OF o SKIP LOCKED LIMIT 1
      ) RETURNING message_id,source_id,presentation
    ) SELECT c.message_id,c.source_id,m.owner_id,m.thread_id AS message_thread_id,i.provider,i.account_id,i.sender_id,i.thread_id,m.text,m.stream_id,m.attachments,m.reply_to_message_id,c.presentation,m.presentation AS message_presentation,m.answer_choices,(${pendingAnswerChoicesSql}) AS answer_choices_pending,
      EXISTS (SELECT 1 FROM turns u WHERE u.id=m.turn_id AND u.owner_id=m.owner_id AND u.handoff_browser_id IS NOT NULL
        AND m.id=(SELECT id FROM messages WHERE turn_id=u.id AND owner_id=u.owner_id AND role='assistant' ORDER BY created_at DESC,id DESC LIMIT 1)) AS browser_handoff,
      EXISTS (SELECT 1 FROM turns u WHERE u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
        AND u.channel=$4 AND u.source IN ('schedule','event')) AS cedar_background
      FROM claimed c JOIN channel_inbox i ON i.source_id=c.source_id JOIN messages m ON m.id=c.message_id`,
      [ownerId, claimId, unavailable, cedarRelayConversation, proactiveLinks.ids()],
    );
    const row = result.rows[0];
    if (!row) return false;
    const block = (
      reason: string,
      state: 'preparing' | 'sending' = 'preparing',
      database: Pool | PoolClient = pool,
    ) =>
      !proactiveLinks.has(row.source_id) && row.source_id.startsWith('cedar-link:')
        ? database.query(
            `UPDATE channel_outbox SET state='pending',reason=NULL,claim_id=NULL,updated_at=now()
          WHERE message_id=$1 AND claim_id=$2 AND state=$3`,
            [row.message_id, claimId, state],
          )
        : database.query(
            `UPDATE channel_outbox SET state='blocked',reason=$2,claim_id=NULL,updated_at=now()
         WHERE message_id=$1 AND claim_id=$3 AND state=$4`,
            [row.message_id, reason, claimId, state],
          );
    let reason: string | null =
      row.owner_id !== ownerId
        ? 'message_owner_changed'
        : row.provider === cedarChannel.id && row.stream_id?.startsWith('private-handoff:')
          ? 'private_handoff'
          : row.cedar_background && !cedarProactiveEnabled
            ? 'channel_access_changed'
            : row.answer_choices && !row.answer_choices_pending
              ? 'question_closed'
              : permitted(row)
                ? null
                : 'channel_access_changed';
    const replyWindowMs = channels.find((channel) => channel.id === row.provider)?.replyWindowMs;
    if (!reason && replyWindowMs !== undefined) {
      const latest = await pool.query(
        `SELECT max(received_at) AS at FROM channel_inbox
        WHERE provider=$1 AND account_id=$2 AND sender_id=$3 AND owner_id=$4`,
        [row.provider, row.account_id, row.sender_id, ownerId],
      );
      if (
        !latest.rows[0]?.at ||
        Date.now() - new Date(latest.rows[0].at).getTime() >= replyWindowMs
      )
        reason = 'reply_window_closed';
    }
    if (reason) {
      await block(reason);
      return true;
    }
    if (!(await currentMessage(row, claimId, 'preparing'))) {
      await block('message_changed');
      return true;
    }
    let attachments: MessagingAttachment[] | undefined;
    let attachmentIds: string[] = [];
    let cedarOmissions: CedarOmission[] = [];
    const canDeliverAttachments = channels.find(
      (channel) => channel.id === row.provider,
    )?.supportsAttachments;
    if (row.provider === cedarChannel.id && row.attachments?.length) {
      const files = new Map<string, NonNullable<ReturnType<typeof visibleCedarFile>>>();
      for (const attachment of row.attachments) {
        const file = visibleCedarFile(attachment);
        if (file) files.set(file.id, file);
      }
      const available: MessagingAttachment[] = [];
      for (const { id, size, name } of files.values()) {
        const noticeName = ordinaryCedarOmissionName(name);
        if (size > cedarFileLimit) {
          cedarOmissions.push({ id, kind: 'tooLarge', name: noticeName });
          continue;
        }
        try {
          if (canDeliverAttachments && options.resolveAttachments && row.message_thread_id) {
            const [attachment] = await options.resolveAttachments(row.message_thread_id, [id], {
              verifyFiles: true,
            });
            if (attachment?.size === size && attachment.name === name) {
              available.push(attachment);
              attachmentIds.push(id);
              continue;
            }
          }
        } catch (cause) {
          logFailure('channel_attachment_unavailable', cause);
        }
        cedarOmissions.push({ id, kind: 'unavailable', name: noticeName });
      }
      if (available.length) attachments = available;
    } else if (row.attachments?.length) {
      try {
        const requested = z
          .array(z.object({ id: z.uuid() }))
          .min(1)
          .parse(row.attachments);
        const unique = [...new Map(requested.map((item) => [item.id, item])).values()];
        if (!options.resolveAttachments || !row.message_thread_id)
          throw new Error('Attachment delivery is unavailable.');
        const resolved = await options.resolveAttachments(
          row.message_thread_id,
          unique.map(({ id }) => id),
        );
        if (resolved.length !== unique.length)
          throw new Error('Attachment delivery is unavailable.');
        if (canDeliverAttachments) {
          attachments = resolved;
          attachmentIds = unique.map(({ id }) => id);
        }
      } catch (cause) {
        logFailure('channel_attachment_unavailable', cause);
        attachments = undefined;
      }
    }
    let text: string;
    let formattedQuestion: string;
    let generated: string | undefined;
    let cedarAttachmentDelivery = false;
    try {
      if (row.presentation && !row.text.trim()) {
        const input =
          row.presentation.kind === 'command'
            ? {
                ...row.presentation,
                attachments: attachments
                  ? ('pending' as const)
                  : row.attachments?.length
                    ? ('in_nod' as const)
                    : ('none' as const),
              }
            : row.presentation;
        generated = await presentChannelText(row.message_thread_id, input, options.present);
      }
      const visual = presentationSchema.safeParse(row.message_presentation);
      const visualText = visual.success ? channelText(presentationText(visual.data)) : undefined;
      let fallback = visualText?.text ?? '';
      const choices = answerChoicesSchema.safeParse(row.answer_choices);
      const question = generated ?? row.text;
      formattedQuestion = choices.success ? questionWithChoices(question, choices.data) : question;
      const safe = channelText(formattedQuestion);
      if (row.provider === cedarChannel.id && row.attachments?.length) {
        const requiresPrivateReview =
          row.browser_handoff ||
          safe.secureAction ||
          visualText?.secureAction ||
          publicText(safe.text) !== safe.text ||
          publicText(fallback) !== fallback;
        if (requiresPrivateReview) {
          attachments = undefined;
          cedarOmissions = [];
          fallback = '';
          text = 'Continue in Nod to review this reply.';
        } else {
          cedarAttachmentDelivery = Boolean(attachments);
          text = attachments
            ? safe.text || 'Nod attached a file.'
            : [safe.text, 'Open Nod to check the attachment.'].filter(Boolean).join('\n\n');
        }
      } else {
        text = await channelReply(formattedQuestion, {
          threadId: row.message_thread_id,
          hasAttachments: !row.presentation && Boolean(row.attachments?.length),
          deliversAttachments: !row.presentation && Boolean(attachments),
          browserHandoff: row.browser_handoff,
          present: options.present,
          fallbackText: fallback,
        });
      }
      if (fallback && text !== fallback) text = [text, fallback].filter(Boolean).join('\n\n');
    } catch (cause) {
      logFailure('channel_presentation_failed', cause);
      await block('presentation_unavailable');
      return true;
    }
    if (generated && !closed && !replacing && permitted(row)) {
      const saved = await transaction(async (client) => {
        const current = await client.query(
          `SELECT 1 FROM channel_outbox WHERE message_id=$1 AND claim_id=$2
           AND state='preparing' FOR UPDATE`,
          [row.message_id, claimId],
        );
        if (!current.rowCount) return false;
        const result = await client.query(
          `UPDATE messages m SET text=$2 WHERE m.id=$1 AND m.owner_id=$3 AND m.hidden_at IS NULL
           AND (m.thread_id IS NULL OR EXISTS (
             SELECT 1 FROM threads th WHERE th.id=m.thread_id AND th.owner_id=$3 AND th.archived_at IS NULL))`,
          [row.message_id, generated, ownerId],
        );
        return Boolean(result.rowCount);
      }, pool);
      if (!saved) {
        await block('thread_changed');
        return true;
      }
      options.refresh?.();
    }
    if (closed || replacing || !permitted(row)) {
      await block('channel_access_changed');
      return true;
    }
    const sending = await transaction(async (client) => {
      const result = await client.query(
        `UPDATE channel_outbox o SET state='sending',updated_at=now() FROM messages m
         WHERE o.message_id=$1 AND o.claim_id=$2 AND o.state='preparing'
           AND m.id=o.message_id AND m.owner_id=$3 AND m.hidden_at IS NULL
           AND m.thread_id IS NOT DISTINCT FROM $4::uuid
           AND (m.thread_id IS NULL OR EXISTS (
             SELECT 1 FROM threads th WHERE th.id=m.thread_id AND th.owner_id=$3 AND th.archived_at IS NULL))
         RETURNING o.message_id`,
        [row.message_id, claimId, ownerId, row.message_thread_id],
      );
      if (!result.rowCount) {
        await block('thread_changed', 'preparing', client);
        return false;
      }
      if (!(await currentMessage(row, claimId, 'sending', client))) {
        await block('thread_changed', 'sending', client);
        return false;
      }
      if (closed || replacing || !permitted(row)) {
        await block('channel_access_changed', 'sending', client);
        return false;
      }
      return true;
    }, pool);
    if (!sending) return true;
    if (closed || replacing || !permitted(row)) {
      await block('channel_access_changed', 'sending');
      return true;
    }
    let postStarted = false;
    try {
      const target = row.reply_to_message_id
        ? ((
            await pool.query(
              `SELECT o.provider_message_id,m.text FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id AND m.hidden_at IS NULL
         WHERE o.message_id=$1 AND o.state='sent' AND i.owner_id=$2 AND i.provider=$3 AND i.account_id=$4 AND i.sender_id=$5 AND i.thread_id=$6`,
              [
                row.reply_to_message_id,
                ownerId,
                row.provider,
                row.account_id,
                row.sender_id,
                row.thread_id,
              ],
            )
          ).rows[0] as { provider_message_id: string; text: string } | undefined)
        : undefined;
      const approval =
        supportsButton(row.provider, 'supportsApprovalButtons') &&
        options.acceptApproval &&
        text === row.text.trim() &&
        (await pendingChannelApproval(pool, row.message_id));
      const interaction =
        supportsButton(row.provider, 'supportsChoiceButtons') &&
        !approval &&
        !row.browser_handoff &&
        (text === formattedQuestion.trim() ||
          (row.provider === 'telegram' &&
            !cedarHandoffLink(formattedQuestion) &&
            !channelText(formattedQuestion).artifact))
          ? await pendingChannelInteraction(pool, row.message_id)
          : undefined;
      const post = (database: Pool | PoolClient) => {
        if (row.source_id.startsWith('cedar-link:') && !proactiveLinks.has(row.source_id))
          return undefined;
        const input = {
          ...(target
            ? {
                replyToMessageId: target.provider_message_id,
                ...(row.provider === 'whatsapp'
                  ? { replyToText: channelText(target.text).text }
                  : {}),
              }
            : {}),
          ...(row.provider === cedarChannel.id && { deliveryId: row.message_id }),
          channelId: row.provider,
          accountId: row.account_id,
          threadId: row.thread_id,
          text,
          ...(approval
            ? {
                approval:
                  approval.title && approval.decline
                    ? { approve: approval.title, decline: approval.decline }
                    : { approve: 'Approve', decline: 'Cancel' },
              }
            : {}),
          ...(interaction ? { interaction } : {}),
          ...(attachments
            ? {
                attachments,
                attachmentFailure: async (files: { name: string; reason?: string }[]) => {
                  const notice = await presentChannelText(
                    row.message_thread_id,
                    {
                      kind: 'delivery',
                      text: '',
                      attachments: 'in_nod',
                      secureAction: false,
                      files: files.map(({ name }) => channelText(name).text),
                    },
                    options.present,
                  );
                  if (
                    !(await currentMessage(row, claimId, 'sending', database)) ||
                    closed ||
                    replacing ||
                    !permitted(row)
                  )
                    return undefined;
                  return [
                    notice,
                    ...files.flatMap(({ name, reason }) =>
                      reason ? [channelText(`${name}: ${reason}`).text] : [],
                    ),
                  ].join('\n\n');
                },
              }
            : {}),
        };
        postStarted = true;
        return transport.post(input);
      };
      const sent = (await options.isRetirableScheduleConfirmation?.(row.message_id))
        ? await transaction(async (client) => {
            const visible = await client.query(
              'SELECT 1 FROM messages WHERE id=$1 AND owner_id=$2 AND hidden_at IS NULL FOR SHARE',
              [row.message_id, ownerId],
            );
            if (
              !visible.rowCount ||
              !(await currentMessage(row, claimId, 'sending', client)) ||
              closed ||
              replacing ||
              !permitted(row)
            )
              return undefined;
            return post(client);
          }, fencePool())
        : (await currentMessage(row, claimId, 'sending')) && !closed && !replacing && permitted(row)
          ? await post(pool)
          : undefined;
      if (!sent) {
        await block('message_changed', 'sending');
        return true;
      }
      const cedarDelivery =
        row.provider === cedarChannel.id &&
        sent.id === row.message_id &&
        (sent.ids?.length ?? 1) === 1;
      const spoken = spokenQuestionFile.safeParse(row.attachments?.[0]);
      const deliveredQuestionFile =
        row.attachments?.length === 1 &&
        cedarAttachmentDelivery &&
        spoken.success &&
        attachmentIds.includes(spoken.data.id);
      const questionDelivery =
        cedarDelivery &&
        !approval &&
        !row.browser_handoff &&
        !row.presentation &&
        !row.message_presentation &&
        (!row.attachments?.length || deliveredQuestionFile) &&
        text === formattedQuestion.trim()
          ? (cedarQuestion(row.text, row.answer_choices)?.digest ?? null)
          : null;
      await pool.query(
        `WITH sent AS (UPDATE channel_outbox SET state='sent',provider_message_id=$2,provider_message_ids=$3,approval_delivery=$5,question_delivery=$8,attachment_delivery=$9,
           reason=CASE WHEN $10::jsonb IS NOT NULL THEN NULL ELSE reason END,
           attachment_omissions=$10::jsonb,claim_id=NULL,updated_at=now()
           WHERE message_id=$1 AND claim_id=$4 AND state='sending' RETURNING message_id)
         UPDATE messages m SET delivered_channel=$6 FROM sent WHERE m.id=sent.message_id AND m.owner_id=$7 AND m.turn_id IS NULL`,
        [
          row.message_id,
          sent.id,
          sent.ids ?? [sent.id],
          claimId,
          approval ? (sent.approvalButtons ? 'buttons' : 'written') : null,
          conversationChannel(row),
          ownerId,
          questionDelivery,
          cedarDelivery && cedarAttachmentDelivery ? attachmentIds : [],
          cedarDelivery ? JSON.stringify(cedarOmissions) : null,
        ],
      );
    } catch (cause) {
      logFailure('channel_send_failed', cause);
      await pool.query(
        `UPDATE channel_outbox SET state=$3,reason=$4,claim_id=NULL,updated_at=now()
         WHERE message_id=$1 AND claim_id=$2 AND state='sending'`,
        [
          row.message_id,
          claimId,
          postStarted ? 'uncertain' : 'pending',
          postStarted ? 'send_not_confirmed' : null,
        ],
      );
      if (!postStarted) return false;
    }
    return true;
  }

  const presence = new Map<string, { at: number; status: string }>();
  const confirmedProgress = new Map<string, string>();
  const acknowledged = new Set<string>();
  let presenceRunning: Promise<void> | undefined;
  let nextPresence: LiveWork[] | undefined;
  let progressCall: { turnId: string; controller: AbortController } | undefined;
  let presenceCall: { turnIds: string[]; controller: AbortController } | undefined;
  const presenceUnavailable = () =>
    closed || replacing || options.admission?.paused || options.admission?.closed;
  const activityStatus = (item?: LiveWork) => {
    const site = item?.doing === 'tool' ? item.site : null;
    const tool = item?.doing === 'tool' ? item.tool : null;
    return [item?.title, item?.step?.trim() || (site && `Using ${site}`) || tool]
      .filter(Boolean)
      .join(': ');
  };

  async function progressStep(work: LiveWork[]) {
    if (!transport.progress || presenceUnavailable()) return;
    updateConfiguration();
    const providers = new Set(
      channels
        .filter((channel) => channel.status === 'configured' && channel.supportsProgress === true)
        .map((channel) => channel.id),
    );
    const targets = new Map(
      work
        .filter((item) => item.messageId && providers.has(item.channel.split(':', 1)[0]!))
        .map((item) => [item.messageId!, item]),
    );
    for (const id of confirmedProgress.keys()) if (!targets.has(id)) confirmedProgress.delete(id);
    const { rows } = await pool.query<
      ChannelIdentity & {
        message_id: string;
        provider_message_id: string;
        thread_id: string;
        text: string;
        live_status: string | null;
      }
    >(
      `SELECT o.message_id,o.provider_message_id,o.live_status,i.provider,i.account_id,i.sender_id,i.thread_id,m.text
       FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id
       JOIN messages m ON m.id=o.message_id AND m.owner_id=i.owner_id
       JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
       WHERE m.owner_id=$1 AND i.provider=ANY($3::text[]) AND o.state='sent'
         AND (th.archived_at IS NULL OR o.live_status IS NOT NULL)
         AND cardinality(o.provider_message_ids)=1 AND m.attachments='[]'::jsonb
         AND m.presentation IS NULL AND o.presentation IS NULL AND o.approval_delivery IS NULL
         AND (o.live_status IS NOT NULL OR o.message_id=ANY($2::uuid[]))`,
      [ownerId, [...targets.keys()], [...providers]],
    );
    for (const row of rows) {
      if (presenceUnavailable()) return;
      if (!permitted(row)) continue;
      const item = targets.get(row.message_id);
      if (item && item.channel !== conversationChannel(row)) continue;
      const original = channelText(row.text);
      const current = channelText(activityStatus(item));
      const status =
        item &&
        !original.secureAction &&
        !original.artifact &&
        original.text.length <= 2500 &&
        !current.secureAction &&
        !current.artifact
          ? Array.from(
              new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(current.text),
              ({ segment }) => segment,
            )
              .slice(0, 1000)
              .join('') || null
          : null;
      if (
        status === row.live_status &&
        (status === null || confirmedProgress.get(row.message_id) === status)
      )
        continue;
      const claimed = await pool.query(
        `UPDATE channel_outbox o SET live_status=COALESCE($3,o.live_status) FROM messages m,channel_inbox i,threads th
         WHERE o.message_id=$1 AND m.id=o.message_id AND m.owner_id=$2 AND i.source_id=o.source_id AND i.owner_id=$2
           AND th.id=m.thread_id AND th.owner_id=$2 AND o.state='sent'
           AND o.live_status IS NOT DISTINCT FROM $4
           AND ($3::text IS NULL OR (th.archived_at IS NULL AND EXISTS (SELECT 1 FROM turns u WHERE u.id=$5 AND u.owner_id=$2
             AND u.thread_id=m.thread_id AND u.channel=$6 AND u.status IN ('queued','running'))))
         RETURNING o.message_id`,
        [
          row.message_id,
          ownerId,
          status,
          row.live_status,
          item?.turnId ?? null,
          item?.channel ?? null,
        ],
      );
      if (!claimed.rowCount) continue;
      if (presenceUnavailable() || !permitted(row)) continue;
      const controller = new AbortController();
      progressCall = { turnId: item?.turnId ?? '', controller };
      const signal = AbortSignal.any([
        receiving.signal,
        controller.signal,
        AbortSignal.timeout(5000),
      ]);
      try {
        await Promise.race([
          transport.progress({
            channelId: row.provider,
            accountId: row.account_id,
            threadId: row.thread_id,
            messageId: row.provider_message_id,
            text: original.text,
            status,
            signal,
          }),
          new Promise<never>((_, reject) => {
            if (signal.aborted) reject(signal.reason);
            else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
        ]);
        signal.throwIfAborted();
        if (status === null) {
          confirmedProgress.delete(row.message_id);
          await pool.query(
            `UPDATE channel_outbox o SET live_status=NULL FROM messages m
             WHERE o.message_id=$1 AND m.id=o.message_id AND m.owner_id=$2 AND o.live_status=$3`,
            [row.message_id, ownerId, row.live_status],
          );
        } else confirmedProgress.set(row.message_id, status);
      } catch (cause) {
        if (!signal.aborted) logFailure('channel_presence_failed', cause);
      } finally {
        progressCall = undefined;
      }
    }
  }

  async function presenceStep(work: LiveWork[]) {
    if (
      closed ||
      replacing ||
      !transport.presence ||
      !options.activity ||
      !channels.some((channel) => channel.status === 'configured' && channel.presenceMs)
    )
      return;
    const live = new Map<string, string>();
    for (const item of work)
      if (item.channel !== 'web') live.set(item.channel, activityStatus(item));
    for (const channel of presence.keys()) if (!live.has(channel)) presence.delete(channel);
    for (const [channel, text] of live) {
      const safe = channelText(text);
      const status = safe.secureAction || safe.artifact ? '' : safe.text;
      const row = (
        await pool.query<ChannelIdentity & { source_id: string; thread_id: string; at: Date }>(
          `SELECT provider,account_id,sender_id,source_id,thread_id,received_at AS at FROM channel_inbox
           WHERE owner_id=$1 AND channel=$2 AND state='submitted' ORDER BY received_at DESC LIMIT 1`,
          [ownerId, channel],
        )
      ).rows[0];
      if (!row || !permitted(row)) continue;
      const settings = channels.find((item) => item.id === row.provider);
      const prefix = `channel:${row.provider}:${row.account_id}:`;
      const last = presence.get(channel);
      if (
        !settings?.presenceMs ||
        (!row.source_id.startsWith(prefix) && !row.source_id.startsWith('interaction:')) ||
        (settings.replyWindowMs !== undefined &&
          Date.now() - row.at.getTime() >= settings.replyWindowMs) ||
        (last?.status === status && Date.now() - last.at < settings.presenceMs)
      )
        continue;
      if (presenceUnavailable()) return;
      presence.set(channel, { at: Date.now(), status });
      const controller = new AbortController();
      presenceCall = {
        turnIds: work.filter((item) => item.channel === channel).map((item) => item.turnId),
        controller,
      };
      const signal = AbortSignal.any([
        receiving.signal,
        controller.signal,
        AbortSignal.timeout(5000),
      ]);
      try {
        await Promise.race([
          transport.presence({
            channelId: row.provider,
            accountId: row.account_id,
            threadId: row.thread_id,
            messageId: row.source_id.slice(prefix.length),
            ...(status ? { status } : {}),
            signal,
          }),
          new Promise<never>((_, reject) => {
            if (signal.aborted) reject(signal.reason);
            else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
        ]);
      } catch (cause) {
        if (!signal.aborted) logFailure('channel_presence_failed', cause);
      } finally {
        presenceCall = undefined;
      }
    }
  }

  async function acknowledgeStep(work: LiveWork[]) {
    const pending = new Set(work.flatMap((item) => item.receivedMessageIds ?? []));
    const changes: Array<[string, string | null]> = [
      ...[...pending]
        .filter((id) => !acknowledged.has(id))
        .map((id) => [id, '👀'] as [string, string]),
      ...[...acknowledged]
        .filter((id) => !pending.has(id))
        .map((id) => [id, null] as [string, null]),
    ];
    for (const [messageId, reaction] of changes) {
      if (presenceUnavailable()) return;
      const free = await pool.query(
        "SELECT 1 FROM messages WHERE id=$1 AND owner_id=$2 AND role='user' AND assistant_reaction IS NULL",
        [messageId, ownerId],
      );
      const sent = free.rowCount
        ? await react(messageId, reaction, AbortSignal.timeout(5000)).then(
            () => true,
            (cause) => {
              logFailure('channel_reaction_failed', cause);
              return false;
            },
          )
        : true;
      if (!sent) continue;
      if (reaction) acknowledged.add(messageId);
      else acknowledged.delete(messageId);
    }
  }

  async function requestPresence() {
    if (!options.activity || presenceUnavailable()) return;
    const work = (await options.activity()).filter((item) => !item.background);
    if (presenceUnavailable()) return;
    nextPresence = work;
    if (progressCall?.turnId && !work.some((item) => item.turnId === progressCall!.turnId))
      progressCall.controller.abort();
    if (presenceCall && !work.some((item) => presenceCall!.turnIds.includes(item.turnId)))
      presenceCall.controller.abort();
    if (presenceRunning) return;
    const release = options.admission?.enter();
    if (options.admission && !release) return;
    presenceRunning = (async () => {
      while (nextPresence && !presenceUnavailable()) {
        const current = nextPresence;
        nextPresence = undefined;
        await progressStep(current);
        if (!nextPresence && !presenceUnavailable()) await presenceStep(current);
        if (!nextPresence && !presenceUnavailable()) await acknowledgeStep(current);
      }
    })()
      .catch((cause) => logFailure('channel_presence_failed', cause))
      .finally(() => {
        presenceRunning = undefined;
        release?.();
      });
  }

  function drain() {
    if (closed || replacing || options.admission?.paused || options.admission?.closed)
      return Promise.resolve();
    if (presenceRunning)
      void requestPresence().catch((cause) => logFailure('channel_presence_failed', cause));
    drainRequested = true;
    if (running) return running;
    const release = options.admission?.enter();
    if (options.admission && !release) return Promise.resolve();
    running = (async () => {
      let pollingError: string | null = null;
      let processingFailed = false;
      try {
        while (drainRequested && !closed && !replacing && !options.admission?.paused) {
          drainRequested = false;
          try {
            await transport.poll?.(
              (message) => accept(message, message.channelId),
              completePairing,
              (reaction) => acceptReaction(reaction, reaction.channelId),
              (approval) => acceptApproval(approval, approval.channelId),
              (interaction) => acceptInteraction(interaction, interaction.channelId),
              (message) => acceptMessage(message, message.channelId, true),
            );
            pollingError = null;
          } catch (cause) {
            pollingError =
              cause instanceof MessagingConnectionError
                ? cause.message
                : 'Channels could not check for new messages. Check the channel setup.';
            logRepeatedFailure(
              'channel_poll_failed',
              cause instanceof Error ? cause.message : String(cause),
              cause,
            );
          }
          const attempt = async (step: () => Promise<unknown>) => {
            try {
              return Boolean(await step());
            } catch (cause) {
              processingFailed = true;
              logFailure('channel_drain_failed', cause);
              return false;
            }
          };
          await attempt(enqueueOutbox);
          let inbox = true;
          let outbox = true;
          while ((inbox || outbox) && !closed && !replacing) {
            if (inbox && (inbox = await attempt(inboxStep))) {
              await attempt(enqueueOutbox);
              outbox = true;
            }
            if (outbox) outbox = await attempt(outboxStep);
          }
          void requestPresence().catch((cause) => logFailure('channel_presence_failed', cause));
        }
      } finally {
        lastError = processingFailed
          ? 'Channel processing needs attention. Check the local database and thread service.'
          : pollingError;
        running = undefined;
        release?.();
      }
    })();
    return running;
  }
  const unsubscribe = options.subscribe(() => {
    void drain();
  });
  transport.onInput?.(() => void drain());
  const timer = setInterval(() => {
    void drain();
  }, options.intervalMs ?? 2000);
  timer.unref();

  async function close() {
    if (closed) return;
    closed = true;
    receiving.abort();
    clearInterval(timer);
    unsubscribe();
    await running;
    await presenceRunning;
    await Promise.allSettled(pendingMedia.values());
    await sendFencePool?.end();
    await transport.close();
  }

  async function replaceTransport(next: MessagingTransport) {
    if (closed || replacing) {
      await next.close();
      throw new Error('Channel configuration is unavailable.');
    }
    replacing = true;
    receiving.abort();
    try {
      await running;
      await presenceRunning;
      await Promise.allSettled(pendingMedia.values());
      await transport.close();
      transport = next;
      next.onInput?.(() => void drain());
      confirmedProgress.clear();
      channels = next.channels.map((channel) => ({
        ...channel,
        allowedSenderIds: [...channel.allowedSenderIds],
      }));
      configuration = channels.map((channel) => ({
        provider: channel.id,
        status: channel.status,
        missing: channel.missing,
        ...(channel.available === undefined ? {} : { available: channel.available }),
        ...(channel.error ? { error: channel.error } : {}),
      }));
      lastError = null;
    } finally {
      receiving = new AbortController();
      replacing = false;
    }
    void drain();
  }

  function registerRoutes(app: FastifyInstance) {
    app.addHook('onClose', close);
    if (options.cedarRelay) {
      const ready = () =>
        !closed &&
        !replacing &&
        !options.admission?.paused &&
        !options.admission?.closed &&
        permitsMessage(cedarRelayIdentity, true);
      if (cedarProactiveEnabled)
        registerCedarLink(app, pool, ownerId, proactiveLinks, ready, () => receiving.signal);
      const uploadsReady = () =>
        Boolean(
          ready() &&
          options.modelConfigured?.() !== false &&
          options.media &&
          options.activeThread &&
          options.submitNewMessage,
        );
      if (options.cedarModels) {
        const models = options.cedarModels;
        app.get(cedarChannel.modelsPath, async (request, reply) => {
          reply.header('cache-control', 'no-store');
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'authorization_required' });
          if (!ready()) return reply.code(503).send({ error: 'cedar_models_unavailable' });
          const snapshot = await models.cedarModels().catch(() => undefined);
          if (!snapshot || !ready())
            return reply.code(503).send({ error: 'cedar_models_unavailable' });
          return snapshot;
        });
        app.put(
          cedarChannel.modelsPath,
          {
            bodyLimit: 2048,
            config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
            errorHandler(error, _request, reply) {
              if (error.statusCode === 429)
                return reply.code(429).send({ error: 'cedar_models_busy' });
              const status = error.statusCode === 413 ? 413 : error.statusCode === 400 ? 400 : 503;
              return reply.code(status).send({
                error: status === 503 ? 'cedar_models_unavailable' : 'invalid_model_selection',
              });
            },
          },
          async (request, reply) => {
            reply.header('cache-control', 'no-store');
            if (!request.headers.authorization)
              return reply.code(401).send({ error: 'authorization_required' });
            if (!ready()) return reply.code(503).send({ error: 'cedar_models_unavailable' });
            const input = cedarModelUpdate.safeParse(request.body);
            if (!input.success) return reply.code(400).send({ error: 'invalid_model_selection' });
            const release = options.admission?.enter();
            if (options.admission && !release)
              return reply.code(503).send({ error: 'cedar_models_unavailable' });
            const disconnect = new AbortController();
            const abort = () => disconnect.abort();
            request.raw.once('aborted', abort);
            reply.raw.once('close', abort);
            if (request.raw.aborted || reply.raw.destroyed) abort();
            const signal = AbortSignal.any([receiving.signal, disconnect.signal]);
            const active = () =>
              !signal.aborted && !request.raw.aborted && !reply.raw.destroyed && ready();
            try {
              if (!active()) return reply.code(503).send({ error: 'cedar_models_unavailable' });
              const saved = await models.selectCedarModel(input.data, active, signal);
              if (!saved || !active())
                return reply.code(503).send({ error: 'cedar_models_unavailable' });
              if (saved === 'conflict')
                return reply.code(409).send({ error: 'model_selection_conflict' });
              return saved;
            } finally {
              request.raw.off('aborted', abort);
              reply.raw.off('close', abort);
              release?.();
            }
          },
        );
      }
      if (options.cedarFeedback) {
        const feedback = options.cedarFeedback;
        app.get(cedarChannel.bugReportsPath, async (request, reply) => {
          reply.header('cache-control', 'no-store');
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'authorization_required' });
          const lock = options.activeThread;
          if (!ready() || !lock)
            return reply.code(503).send({ error: 'cedar_channel_unavailable' });
          const scope = await transaction(
            async (client) => {
              const { id: threadId } = await lock(client);
              const { rows } = await client.query<{ chatClearedAt: string | null }>(
                `SELECT ${chatClearMarkerSql} AS "chatClearedAt" FROM threads
                 WHERE id=$1 AND owner_id=$2 AND archived_at IS NULL`,
                [threadId, ownerId],
              );
              return { threadId, chatClearedAt: rows[0]!.chatClearedAt };
            },
            pool,
            receiving.signal,
          );
          const cards = await feedback.reviewCedarDrafts(scope);
          if (!ready()) return reply.code(503).send({ error: 'cedar_channel_unavailable' });
          return { cards };
        });
        app.post(
          cedarChannel.bugReportsPath,
          {
            bodyLimit: 2048,
            config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
          },
          async (request, reply) => {
            reply.header('cache-control', 'no-store');
            if (!request.headers.authorization)
              return reply.code(401).send({ error: 'authorization_required' });
            if (!ready()) return reply.code(503).send({ error: 'cedar_channel_unavailable' });
            const parsed = cedarBugReportDecisionBody.safeParse(request.body);
            if (!parsed.success) return reply.code(400).send({ error: 'invalid_cedar_bug_report' });
            const release = options.admission?.enter();
            if (options.admission && !release)
              return reply.code(503).send({ error: 'cedar_channel_unavailable' });
            const generation = receiving.signal;
            const abandoned = () =>
              generation.aborted || !ready() || request.raw.aborted || reply.raw.destroyed;
            try {
              const { digest, attempt, ...scope } = parsed.data;
              const status = await feedback.sendReviewedCedarDraft(
                scope,
                digest,
                abandoned,
                attempt,
              );
              if (status === 'unavailable')
                return reply.code(409).send({ error: 'cedar_bug_report_unavailable' });
              return { status };
            } finally {
              release?.();
            }
          },
        );
      }
      app.get<{ Querystring: { media?: string; stickers?: string } }>(
        cedarChannel.attachmentsPath,
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'authorization_required' });
          return {
            version: 1,
            attachments: uploadsReady(),
            ...(request.query.media === '1' ? { reviewedMedia: true } : {}),
            ...(request.query.stickers === '1' ? { stickers: true } : {}),
          };
        },
      );
      let uploading = false;
      app.post(
        cedarChannel.attachmentsPath,
        {
          config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
        },
        async (request, reply) => {
          reply.header('cache-control', 'no-store');
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'authorization_required' });
          if (uploading || !uploadsReady())
            return reply.code(503).send({ error: 'attachment_upload_unavailable' });
          const release = options.admission?.enter();
          if (options.admission && !release)
            return reply.code(503).send({ error: 'attachment_upload_unavailable' });
          uploading = true;
          const disconnect = new AbortController();
          const abort = () => disconnect.abort();
          request.raw.once('aborted', abort);
          reply.raw.once('close', abort);
          const stop = options.stopSignal?.();
          const signal = AbortSignal.any([
            receiving.signal,
            disconnect.signal,
            AbortSignal.timeout(120_000),
            ...(stop ? [stop] : []),
          ]);
          const abortBody = () => {
            if (!request.raw.complete) request.raw.destroy();
          };
          signal.addEventListener('abort', abortBody, { once: true });
          let media: Awaited<ReturnType<ChannelMedia['prepare']>> | undefined;
          try {
            checkCedarUploadRequest(request);
            const { message, attachments, digest } = await readCedarUpload(request, signal);
            const hasVoice = attachments.some((attachment) => attachment.voice);
            const { messageId, text, ...context } = message;
            const sourceId = `channel:${cedarChannel.id}:${cedarChannel.accountId}:${messageId}`;
            const channel = conversationChannel(cedarRelayIdentity);
            const conflict = () => new CedarUploadFailure(409, 'attachment_message_unavailable');
            const checkPrivateInput = async (client: PoolClient, value: string, code: string) => {
              const verification = classifyVerificationReply(value).kind;
              if (
                verification === 'code' ||
                securityCodeIn(value) ||
                labeledVerificationCode(value) ||
                ((verification !== 'ordinary' || codeBearingPaymentReply(value)) &&
                  ((await options.privateInputPendingInThread?.(context.threadId, client)) ?? true))
              )
                throw new CedarUploadFailure(422, code);
            };
            const check = async (client: PoolClient) => {
              signal.throwIfAborted();
              const current = await options.activeThread!(client);
              if (
                !uploadsReady() ||
                current.id !== context.threadId ||
                !(
                  await client.query(
                    `SELECT 1 FROM threads WHERE id=$1 AND owner_id=$2
                 AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $3::text`,
                    [current.id, ownerId, context.chatClearedAt],
                  )
                ).rowCount
              )
                throw conflict();
              const previous = (
                await client.query<{
                  message_id: string;
                  turn_id: string | null;
                  digest: string | null;
                }>(
                  `SELECT i.message_id, i.turn_id, i.new_message->>'attachmentDigest' AS digest
               FROM channel_inbox i WHERE i.source_id=$1 AND i.owner_id=$2 AND i.conversation_thread_id=$3
                 AND i.state='submitted'`,
                  [sourceId, ownerId, current.id],
                )
              ).rows[0];
              if (previous) {
                if (
                  previous.message_id !== messageId ||
                  previous.digest !== digest ||
                  !previous.turn_id
                )
                  throw conflict();
                return { messageId, turnId: previous.turn_id };
              }
              if (
                (
                  await client.query(
                    `SELECT 1 FROM channel_inbox WHERE source_id=$1
               UNION ALL SELECT 1 FROM messages WHERE id=$2`,
                    [sourceId, messageId],
                  )
                ).rowCount ||
                (context.replyToMessageId &&
                  !(await options.canReply?.(client, current.id, context.replyToMessageId)))
              )
                throw conflict();
              if (
                hasVoice &&
                ((await options.privateInputPendingInThread?.(current.id, client)) ?? true)
              )
                throw new CedarUploadFailure(422, 'private_attachment_transcript');
              await checkPrivateInput(client, text, 'private_attachment_caption');
              return undefined;
            };
            const prior = await transaction(check, pool, signal);
            if (prior) return reply.code(202).send(prior);
            media = await options.media!.prepare(attachments, signal, async () => {
              if (await transaction(check, pool, signal)) throw conflict();
            });
            const transcript = media.text;
            const prompt = transcript ? [text, transcript].filter(Boolean).join('\n\n') : undefined;
            if (prompt && prompt.length > 100_000)
              throw new CedarUploadFailure(422, 'attachment_transcript_too_long');
            const onAccepted = options.messageAccepted?.();
            const saved = await transaction(
              async (client) => {
                const replay = await check(client);
                if (replay) return { receipt: replay, accepted: false };
                if (transcript)
                  await checkPrivateInput(client, transcript, 'private_attachment_transcript');
                if (text && prompt)
                  await checkPrivateInput(client, prompt, 'private_attachment_transcript');
                const artifacts = await media!.save(client, context.threadId);
                const turnId = await options.submitNewMessage!(client, {
                  ...context,
                  text,
                  ...(prompt ? { prompt } : {}),
                  attachments: artifacts,
                  sourceId,
                  channel,
                  messageId,
                  signal,
                });
                signal.throwIfAborted();
                if (!turnId || !uploadsReady()) throw conflict();
                if (media!.usageIds.length)
                  await options.attributeMediaUsage?.(client, media!.usageIds, turnId);
                await client.query(
                  `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,
                 received_at,message_id,state,turn_id,owner_id,channel,conversation_thread_id,new_message,attachments)
               VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp(),$7,'submitted',$8,$9,$10,$5::text::uuid,$11,$12)`,
                  [
                    sourceId,
                    cedarChannel.id,
                    cedarChannel.accountId,
                    cedarChannel.senderId,
                    context.threadId,
                    text,
                    messageId,
                    turnId,
                    ownerId,
                    channel,
                    JSON.stringify({ ...context, attachmentDigest: digest }),
                    JSON.stringify(artifacts),
                  ],
                );
                return { receipt: { messageId, turnId }, accepted: true };
              },
              pool,
              signal,
            );
            if (saved.accepted) {
              onAccepted?.(cedarChannel.id);
              options.refresh?.();
              void drain();
            }
            return reply.code(202).send(saved.receipt);
          } catch (error) {
            await media?.dispose().catch(() => {});
            if (error instanceof CedarUploadFailure)
              return reply.code(error.status).send({ error: error.code });
            if (error instanceof ChannelMediaFailure) {
              if (error.reason === 'speech_setup_required')
                return reply.code(412).send({ error: 'nod_speech_setup_required' });
              if (error.reason === 'text_too_long')
                return reply.code(422).send({ error: 'attachment_transcript_too_long' });
              if (error.reason === 'transcription_unavailable')
                return reply.code(422).send({ error: 'attachment_transcription_unavailable' });
            }
            return reply.code(503).send({ error: 'attachment_upload_unavailable' });
          } finally {
            uploading = false;
            request.raw.off('aborted', abort);
            reply.raw.off('close', abort);
            signal.removeEventListener('abort', abortBody);
            release?.();
          }
        },
      );
      app.get<{ Querystring: { maxBytes?: string } }>(
        cedarChannel.filesPath,
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          const lock = options.activeThread;
          if (!ready() || !lock || !options.resolveAttachments)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          const files = await transaction(
            async (client) => {
              const thread = await lock(client);
              return cedarFiles(client, thread.id, cedarDownloadLimit(request.query.maxBytes));
            },
            pool,
            receiving.signal,
          );
          if (!ready()) return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          return { files };
        },
      );
      app.get<{ Params: { id: string }; Querystring: { maxBytes?: string } }>(
        cedarChannel.filesPath + '/:id',
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          const lock = options.activeThread;
          if (!ready() || !lock || !options.resolveAttachments)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          const id = z.uuid().safeParse(request.params.id);
          if (!id.success) return reply.code(400).send({ error: 'Choose a delivered Nod file.' });
          const signal = receiving.signal;
          const limit = cedarDownloadLimit(request.query.maxBytes);
          const target = await transaction(
            async (client) => {
              const thread = await lock(client);
              const [file] = await cedarFiles(client, thread.id, limit, id.data.toLowerCase());
              return file && { threadId: thread.id, file };
            },
            pool,
            signal,
          );
          if (!target) return reply.code(404).send({ error: 'Nod file unavailable.' });
          try {
            const [file] = await options.resolveAttachments(target.threadId, [target.file.id]);
            if (!file || file.size !== target.file.size)
              return reply.code(404).send({ error: 'Nod file unavailable.' });
            const bytes = await file.read(signal);
            const stillVisible = await transaction(
              async (client) => {
                const current = await lock(client);
                return (
                  current.id === target.threadId &&
                  (await cedarFiles(client, current.id, limit, target.file.id)).length > 0
                );
              },
              pool,
              signal,
            );
            if (
              !ready() ||
              signal.aborted ||
              !stillVisible ||
              bytes.byteLength !== target.file.size
            )
              return reply.code(404).send({ error: 'Nod file unavailable.' });
            return reply
              .type('application/octet-stream')
              .header('cache-control', 'no-store')
              .send(Buffer.from(bytes));
          } catch {
            return reply.code(404).send({ error: 'Nod file unavailable.' });
          }
        },
      );
      app.get(cedarChannel.commandsPath, async (request, reply) => {
        if (!request.headers.authorization)
          return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
        return { available: ready() && Boolean(options.taskCommand) };
      });
      app.post(
        cedarChannel.commandsPath,
        { bodyLimit: 4096, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          const lock = options.activeThread;
          if (!ready() || !lock || !options.taskCommand)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          const parsed = cedarCommandBody.safeParse(request.body);
          if (!parsed.success)
            return reply.code(400).send({ error: 'Choose a supported Nod command.' });
          const release = options.admission?.enter();
          if (options.admission && !release)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          try {
            const command = parsed.data.command;
            const compose =
              command === 'usage' || command === 'memory'
                ? await options.commandReply?.(command)
                : undefined;
            const recorded = await transaction(
              async (client) => {
                const thread = await lock(client);
                if (!ready() || thread.id !== parsed.data.threadId) return;
                return recordCedarCommand(client, parsed.data, compose);
              },
              pool,
              receiving.signal,
            );
            if (!recorded)
              return reply.code(409).send({ error: 'This Nod command is no longer available.' });
            if ('afterCommit' in recorded) await recorded.afterCommit?.();
            void drain();
            return { recorded: true };
          } finally {
            release?.();
          }
        },
      );
      app.get(cedarChannel.questionsPath, async (request, reply) => {
        if (!request.headers.authorization)
          return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
        const lock = options.activeThread;
        if (!ready() || !lock || !options.acceptQuestion)
          return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
        const questions = await transaction(
          async (client) => {
            const thread = await lock(client);
            return cedarQuestions(client, thread.id);
          },
          pool,
          receiving.signal,
        );
        if (!ready()) return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
        return { cards: questions.map(({ card }) => card) };
      });
      app.post(
        cedarChannel.answersPath,
        { bodyLimit: 32 * 1024, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          const lock = options.activeThread;
          if (!ready() || !lock || !options.acceptQuestion)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          const parsed = cedarQuestionAnswerBody.safeParse(request.body);
          if (!parsed.success)
            return reply.code(400).send({ error: 'Answer a current Nod question.' });
          const stop = options.stopSignal?.();
          const signal = stop ? AbortSignal.any([receiving.signal, stop]) : receiving.signal;
          const release = options.admission?.enter();
          if (options.admission && !release)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          try {
            const recorded = await transaction(
              async (client) => {
                const thread = await lock(client);
                if (!ready() || thread.id !== parsed.data.threadId) return false;
                return recordCedarAnswer(client, thread.id, parsed.data, signal);
              },
              pool,
              signal,
            );
            if (recorded === 'private_answer')
              return reply.code(422).send({ error: 'Enter private codes in Nod.' });
            if (recorded) {
              options.refresh?.();
              return { recorded: true };
            }
            return reply
              .code(409)
              .send({ error: 'This Nod question is not available for that answer.' });
          } finally {
            release?.();
          }
        },
      );
      app.get<{
        Querystring: {
          include?: string;
          deletes?: string;
          calendar?: string;
          calendarRename?: string;
          gmailTrash?: string;
          gmailLabels?: string;
          gmailPriority?: string;
          calendarReschedule?: string;
          calendarCreate?: string;
          calendarDetails?: string;
          schedulePause?: string;
        };
      }>(cedarChannel.approvalsPath, async (request, reply) => {
        if (!request.headers.authorization)
          return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
        const activeThread = options.activeThread;
        if (!ready() || !activeThread)
          return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
        const cards = await transaction(
          async (client) => {
            const thread = await activeThread(client);
            const send = request.query.include === 'send';
            const deletes = send && request.query.deletes === '1';
            const calendar = deletes && request.query.calendar === '1';
            const calendarRename = calendar && request.query.calendarRename === '1';
            const gmailTrash = calendarRename && request.query.gmailTrash === '1';
            const gmailLabels = gmailTrash && request.query.gmailLabels === '1';
            const gmailPriority = gmailLabels && request.query.gmailPriority === '1';
            const calendarReschedule = gmailPriority && request.query.calendarReschedule === '1';
            const calendarCreate = calendarReschedule && request.query.calendarCreate === '1';
            return cedarReviewCards(client, thread.id, null, {
              send,
              deletes,
              calendar,
              calendarRename,
              gmailTrash,
              gmailLabels,
              gmailPriority,
              calendarReschedule,
              calendarCreate,
              calendarDetails: calendarCreate && request.query.calendarDetails === '1',
              schedulePause: request.query.schedulePause === '1',
            });
          },
          pool,
          receiving.signal,
        );
        if (!ready()) return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
        return { cards };
      });
      app.post(
        cedarChannel.settlementPath,
        { bodyLimit: 4096, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          const activeThread = options.activeThread;
          const binding = options.cedarApprovalBinding;
          if (!ready() || !activeThread || !binding) return reply.code(503).send();
          const parsed = cedarDecisionBody
            .omit({ approved: true })
            .strict()
            .safeParse(request.body);
          if (!parsed.success) return reply.code(400).send();
          const { threadId, chatClearedAt, messageId, approvalId, digest } = parsed.data;
          const status = await transaction(
            async (client) => {
              if ((await activeThread(client)).id !== threadId) return;
              const {
                rows: [row],
              } = await client.query<CedarApprovalRow & { settlement: string | null }>(
                `SELECT m.id AS message_id,a.id AS approval_id,m.thread_id,${chatClearMarkerSql} AS chat_cleared_at,
                 a.action,a.args,a.details,a.expected_revision,a.instruction_change,
                 CASE WHEN e.id IS NOT NULL AND e.source='resume' AND e.parent_turn_id=a.turn_id
                   AND (answer.reply_to_message_id=m.id OR e.source_id IN
                     ('confirmation:'||a.id::text||':accepted','confirmation:'||a.id::text||':declined'))
                   THEN 'answered'
                   WHEN a.execution_turn_id IS NULL AND (a.status='expired' OR
                     (a.status='pending' AND u.status NOT IN ('running','waiting'))) THEN 'expired' END AS settlement
               FROM approvals a JOIN messages m ON m.id=a.confirmation_message_id AND m.owner_id=a.owner_id
                 AND m.thread_id=a.thread_id AND m.turn_id=a.turn_id
               JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
               JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id
               LEFT JOIN turns e ON e.id=a.execution_turn_id AND e.thread_id=a.thread_id AND e.owner_id=a.owner_id
               LEFT JOIN messages answer ON answer.id=e.message_id AND answer.turn_id=e.id AND answer.role='user'
                 AND answer.thread_id=a.thread_id AND answer.owner_id=a.owner_id
               JOIN channel_outbox o ON o.message_id=m.id AND o.state='sent' AND o.approval_delivery='buttons'
                 AND o.provider_message_ids=ARRAY[m.id::text]
               JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=m.owner_id
                 AND i.conversation_thread_id=m.thread_id AND i.state='submitted'
               WHERE a.owner_id=$1 AND a.id=$2 AND m.id=$3 AND th.id=$4::uuid AND th.archived_at IS NULL
                 AND i.provider=$5 AND i.account_id=$6 AND i.sender_id=$7 AND i.thread_id=$4::text
                 AND u.channel=$8 AND m.hidden_at IS NULL AND m.role='assistant' AND m.attachments='[]'::jsonb
                 AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity') AND u.handoff_browser_id IS NULL
                 AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $9::text`,
                [
                  ownerId,
                  approvalId,
                  messageId,
                  threadId,
                  cedarChannel.id,
                  cedarChannel.accountId,
                  cedarChannel.senderId,
                  cedarRelayConversation,
                  chatClearedAt,
                ],
              );
              if (!row?.settlement) return;
              const schedule = cedarSchedulePauseReview(row);
              if (schedule) return schedule.digest === digest ? row.settlement : undefined;
              const review = cedarApprovalReview(row);
              if (
                !review ||
                review.card.digest !== digest ||
                (await binding(review.connectionId, client)) !== review.verifiedBinding
              )
                return;
              return row.settlement;
            },
            pool,
            receiving.signal,
          );
          if (!ready()) return reply.code(503).send();
          return status ? { status } : reply.code(409).send();
        },
      );
      app.post(
        cedarChannel.decisionsPath,
        {
          bodyLimit: 4096,
          config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
        },
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          if (!ready()) return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          const parsed = cedarDecisionBody.safeParse(request.body);
          if (!parsed.success)
            return reply
              .code(400)
              .send({ error: 'Send a decision for a current Nod approval card.' });
          const decision = parsed.data;
          let outcome: TapResult | undefined;
          const release = options.admission?.enter();
          if (options.admission && !release)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          try {
            await acceptApproval(
              {
                channelId: cedarChannel.id,
                accountId: cedarChannel.accountId,
                senderId: cedarChannel.senderId,
                threadId: decision.threadId,
                messageId: decision.messageId,
                approved: decision.approved,
                async acknowledge(result) {
                  outcome = result;
                },
              },
              cedarChannel.id,
              decision,
            );
            if (outcome === 'recorded') return { recorded: true };
            return reply
              .code(outcome === 'retry' ? 503 : 409)
              .send({ error: 'This Nod approval is not available for that decision.' });
          } finally {
            release?.();
          }
        },
      );
      app.get<{ Querystring: { activity?: string; queueing?: string } }>(
        cedarChannel.statusPath,
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          const relayReady = ready();
          const features = {
            version: 1,
            messages: relayReady && options.modelConfigured?.() !== false,
            ...(request.query.queueing === '1' && { stableMessageIds: true }),
          };
          if (!relayReady || request.query.activity !== '1') return features;
          const last = (
            await pool.query<{ received_at: Date }>(
              `SELECT received_at FROM channel_inbox
               WHERE owner_id=$1 AND channel=$2 AND state='submitted'
                 AND provider=$3 AND account_id=$4 AND sender_id=$5
               ORDER BY received_at DESC LIMIT 1`,
              [
                ownerId,
                cedarRelayConversation,
                cedarChannel.id,
                cedarChannel.accountId,
                cedarChannel.senderId,
              ],
            )
          ).rows[0];
          if (!ready()) return { version: 1, messages: false };
          reply.header('Cache-Control', 'no-store');
          return {
            ...features,
            activity: { lastMessageAtMs: last?.received_at.getTime() ?? null },
          };
        },
      );
      app.post(
        cedarChannel.messagesPath,
        { bodyLimit: 32 * 1024, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
        async (request, reply) => {
          if (!request.headers.authorization)
            return reply.code(401).send({ error: 'Cedar requires the Nod server bearer.' });
          if (!ready()) return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          if (options.modelConfigured?.() === false)
            return reply
              .code(409)
              .send({ error: 'Choose a model in Nod before sending a message.' });
          const parsed = cedarMessageBody
            .extend({ queuedOffline: z.literal(true).optional() })
            .safeParse(request.body);
          if (
            !parsed.success ||
            (parsed.data.taskReplyId && !parsed.data.replyToMessageId) ||
            (parsed.data.queuedOffline && parsed.data.replyToMessageId)
          )
            return reply
              .code(400)
              .send({ error: 'Send a message with the current Nod conversation.' });
          const { messageId, text, queuedOffline: _queuedOffline, ...newMessage } = parsed.data;
          const sourceId = `channel:${cedarChannel.id}:${cedarChannel.accountId}:${messageId}`;
          const release = options.admission?.enter();
          if (options.admission && !release)
            return reply.code(503).send({ error: 'Cedar channel is unavailable.' });
          try {
            await acceptMessage(
              {
                channelId: cedarChannel.id,
                accountId: cedarChannel.accountId,
                senderId: cedarChannel.senderId,
                threadId: newMessage.threadId,
                messageId,
                text,
                newMessage,
                sentAt: new Date(),
              },
              cedarChannel.id,
              true,
              true,
            );
            const row = (
              await pool.query<{
                state: string;
                message_id: string;
                turn_id: string | null;
                text: string;
                new_message: NewMessageContext | null;
              }>(
                `SELECT i.state,i.message_id,i.turn_id,i.text,i.new_message FROM channel_inbox i
               JOIN threads th ON th.id=i.conversation_thread_id AND th.owner_id=i.owner_id AND th.archived_at IS NULL
               WHERE i.source_id=$1 AND i.owner_id=$2 AND i.provider=$3 AND i.account_id=$4 AND i.sender_id=$5
                 AND i.new_message->>'attachmentDigest' IS NULL
                 AND ${chatClearMarkerSql} IS NOT DISTINCT FROM i.new_message->>'chatClearedAt'`,
                [sourceId, ownerId, cedarChannel.id, cedarChannel.accountId, cedarChannel.senderId],
              )
            ).rows[0];
            if (!row || row.state === 'discarded')
              return reply.code(409).send({
                error: 'The Cedar message was unavailable. Refresh Nod before sending again.',
              });
            if (
              row.text !== text ||
              row.new_message?.threadId !== newMessage.threadId ||
              row.new_message.chatClearedAt !== newMessage.chatClearedAt ||
              row.new_message.replyToMessageId !== newMessage.replyToMessageId ||
              row.new_message.taskReplyId !== newMessage.taskReplyId
            )
              return reply.code(409).send({ error: 'The Cedar message ID is already in use.' });
            if (row.state !== 'pending_explicit' && row.state !== 'submitted')
              return reply.code(409).send({ error: 'The Cedar message was unavailable.' });
            void drain();
            return reply.code(202).send({ messageId: row.message_id, turnId: row.turn_id });
          } finally {
            release?.();
          }
        },
      );
    }
    app.get('/api/channels', async () => {
      return {
        channels: await status(),
        error: lastError,
        inbox: (
          await pool.query(
            'SELECT state,count(*)::int AS count FROM channel_inbox WHERE owner_id=$1 GROUP BY state',
            [ownerId],
          )
        ).rows,
        deliveries: (
          await pool.query(
            'SELECT o.state,count(*)::int AS count FROM channel_outbox o JOIN channel_inbox i ON i.source_id=o.source_id WHERE i.owner_id=$1 GROUP BY o.state',
            [ownerId],
          )
        ).rows,
      };
    });
    app.register(async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser(
        '*',
        { parseAs: 'buffer', bodyLimit: 256 * 1024 },
        (_request, body, done) => done(null, body),
      );
      scope.route<{ Params: { provider: string } }>({
        method: ['GET', 'POST'],
        url: '/api/webhooks/:provider',
        async handler(request, reply) {
          if (replacing || closed)
            return reply.code(503).send({ error: 'Channel configuration is changing. Try again.' });
          const channelId = request.params.provider;
          if (
            !channels.some((channel) => channel.id === channelId && channel.status === 'configured')
          )
            return reply.code(404).send({ error: 'Channel is not configured.' });
          const currentTransport = transport;
          const result = await currentTransport.receive({
            channelId,
            method: request.method,
            headers: request.headers,
            query: request.query,
            body: Buffer.isBuffer(request.body) ? request.body : new Uint8Array(),
          });
          if (replacing || currentTransport !== transport)
            return reply.code(503).send({ error: 'Channel configuration changed. Try again.' });
          if (result.status >= 200 && result.status < 300) {
            for (const message of result.messages ?? []) await accept(message, channelId);
            for (const reaction of result.reactions ?? [])
              await acceptReaction(reaction, channelId);
            for (const approval of result.approvals ?? [])
              await acceptApproval(approval, channelId);
            for (const interaction of result.interactions ?? [])
              await acceptInteraction(interaction, channelId);
            if (result.messages?.length) void drain();
            if (result.pairing?.channelId === channelId) await completePairing(result.pairing);
          }
          if (result.contentType) reply.type(result.contentType);
          return reply.code(result.status).send(result.body);
        },
      });
    });
  }

  return {
    registerRoutes,
    drain,
    close,
    replaceTransport,
    ownerChannel,
    proactiveDestination,
    activeProactiveLinks: () => proactiveLinks.ids(),
    status,
    react,
    async pairing() {
      if (closed || replacing || !transport.pairing) throw new Error('QR pairing is unavailable.');
      return transport.pairing();
    },
    async unlink() {
      if (closed || replacing) throw new Error('Channel configuration is unavailable.');
      await transport.unlink?.();
    },
    async cancelPairing(pairingId: string, restart = false) {
      if (closed || replacing) return false;
      return (await transport.cancelPairing?.(pairingId, restart)) ?? false;
    },
  };
}
