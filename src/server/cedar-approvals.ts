import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseFragment } from 'parse5';
import { z } from 'zod';
import type { Pool } from 'pg';
import { channelText } from './channel-text.ts';
import { confirmationText, safePlainApprovalField } from './communication.ts';
import type { InstructionChange } from './owner-instructions.ts';
import { chatClearMarkerSql } from './turn-chain.ts';
import { gmailItemId, gmailLabelChange, gmailMessageArgs } from './action-presentation.ts';

export const cedarDraftAction = 'GMAIL_CREATE_EMAIL_DRAFT';
export const cedarSendAction = 'GMAIL_SEND_EMAIL';
export const cedarDeleteMessageAction = 'GMAIL_DELETE_MESSAGE';
export const cedarDeleteDraftAction = 'GMAIL_DELETE_DRAFT';
export const cedarGmailTrashAction = 'GMAIL_MOVE_TO_TRASH';
export const cedarGmailRestoreAction = 'GMAIL_UNTRASH_MESSAGE';
export const cedarGmailLabelAction = 'GMAIL_ADD_LABEL_TO_EMAIL';
export const cedarCalendarDeleteAction = 'GOOGLECALENDAR_DELETE_EVENT';
export const cedarCalendarPatchAction = 'GOOGLECALENDAR_PATCH_EVENT';
export const cedarCalendarCreateAction = 'GOOGLECALENDAR_CREATE_EVENT';

export type CedarApprovalDecision = { messageId: string; decision: 'approved' | 'declined' };

export async function readCedarApprovalDecisions(
  pool: Pick<Pool, 'query'>,
  ownerId: string,
  threadId: string,
  clearMarker: string | null,
  messageIds: string[],
  channel: string,
): Promise<CedarApprovalDecision[]> {
  if (!messageIds.length) return [];
  const { rows } = await pool.query<CedarApprovalDecision>(
    `SELECT m.id AS "messageId",
       CASE WHEN answer.approval_answer THEN 'approved' ELSE 'declined' END AS decision
     FROM messages m
     JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
     JOIN approvals a ON a.confirmation_message_id=m.id AND a.owner_id=m.owner_id
       AND a.thread_id=m.thread_id AND a.turn_id=m.turn_id
     JOIN turns e ON e.id=a.execution_turn_id AND e.owner_id=a.owner_id AND e.thread_id=a.thread_id
     JOIN messages answer ON answer.id=e.message_id AND answer.owner_id=e.owner_id
       AND answer.thread_id=e.thread_id AND answer.turn_id=e.id AND answer.reply_to_message_id=m.id
     JOIN channel_outbox o ON o.message_id=m.id
       AND o.state='sent' AND o.approval_delivery='buttons' AND o.provider_message_ids=ARRAY[m.id::text]
     JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=m.owner_id
       AND i.conversation_thread_id=m.thread_id AND i.channel=$5
     WHERE m.owner_id=$1 AND m.thread_id=$2 AND m.id=ANY($3::uuid[])
       AND th.archived_at IS NULL AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $4::text
       AND m.role='assistant' AND m.hidden_at IS NULL AND m.attachments='[]'::jsonb
       AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
       AND a.action=ANY($6::text[])
       AND (a.action<>$7 OR a.details @> '{"verifiedGmailLabel":true}'::jsonb)
       AND e.source='resume' AND e.parent_turn_id=a.turn_id AND e.channel=$5
       AND answer.role='user' AND answer.approval_answer IS NOT NULL
       AND e.source_id='confirmation:'||a.id::text||
         CASE WHEN answer.approval_answer THEN ':accepted' ELSE ':declined' END`,
    [
      ownerId,
      threadId,
      messageIds,
      clearMarker,
      channel,
      [
        cedarDraftAction,
        cedarSendAction,
        cedarDeleteMessageAction,
        cedarDeleteDraftAction,
        cedarGmailTrashAction,
        cedarGmailRestoreAction,
        cedarGmailLabelAction,
        cedarCalendarDeleteAction,
        cedarCalendarPatchAction,
        cedarCalendarCreateAction,
        ...cedarSchedulePauseActions,
      ],
      cedarGmailLabelAction,
    ],
  );
  return rows;
}

export function isCedarEmailAction(action: string) {
  return action === cedarDraftAction || action === cedarSendAction;
}

const plaintextEmailArgs = z
  .object({
    connectionId: z.uuid(),
    recipient_email: z.email().max(320),
    extra_recipients: z.array(z.email().max(320)).max(8).optional(),
    subject: z
      .string()
      .max(300)
      .regex(/^[^\u0000\r\n]*$/u),
    body: z.string().refine((text) => Buffer.byteLength(text) <= 4000 && !text.includes('\0')),
    user_id: z.literal('me').optional(),
    is_html: z.literal(false).optional(),
  })
  .strict();

const draftDetails = z.object({
  account: z.object({ identity: z.email().max(320) }),
  verifiedBinding: z.string().min(1).max(4096),
});

const header = z
  .string()
  .min(1)
  .max(320)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const deletionMetadata = z.object({
  subject: header.max(300).optional(),
  from: header.optional(),
  to: header.optional(),
  cc: header.optional(),
  bcc: header.optional(),
});
const draftDeleteArgs = gmailMessageArgs
  .omit({ message_id: true })
  .extend({ draft_id: gmailItemId });

export function isCedarGmailTrashAction(action: string) {
  return action === cedarGmailTrashAction || action === cedarGmailRestoreAction;
}

function safeReviewField(field: string) {
  return confirmationText(field) === field && channelText(field).text === field.trim();
}

export type CedarApprovalRow = {
  message_id: string;
  approval_id: string;
  thread_id: string;
  chat_cleared_at: string | null;
  action: string;
  expected_revision?: number | null;
  instruction_change?: InstructionChange | null;
  args: unknown;
  details: unknown;
};

export const cedarSchedulePauseActions = ['NOD_schedule_pause', 'NOD_schedule_cancel'] as const;

export function cedarSchedulePauseReview(row: CedarApprovalRow) {
  if (!cedarSchedulePauseActions.some((action) => row.action === action)) return;
  const args = z.object({ id: z.uuid() }).strict().safeParse(row.args);
  const snapshot = z
    .object({ title: z.string().min(1).max(300), enabled: z.literal(true) })
    .passthrough();
  const details = z.object({ schedule: snapshot }).safeParse(row.details);
  const change = z
    .object({
      before: snapshot,
      changes: z.object({ enabled: z.literal(false) }).strict(),
      after: z.record(z.string(), z.unknown()),
      rules: z.string(),
    })
    .passthrough()
    .safeParse(row.instruction_change);
  if (
    !args.success ||
    !details.success ||
    !change.success ||
    !Number.isSafeInteger(row.expected_revision) ||
    row.expected_revision! < 0
  )
    return;
  const before = details.data.schedule;
  if (
    !isDeepStrictEqual(before, change.data.before) ||
    !isDeepStrictEqual({ ...before, enabled: false }, change.data.after) ||
    !safePlainApprovalField(before.title) ||
    !safeReviewField(before.title) ||
    before.title !== before.title.trim() ||
    /[\\/%]/u.test(before.title) ||
    before.title.includes('[truncated]') ||
    /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(before.title)
  )
    return;
  const target = {
    id: args.data.id.toLowerCase(),
    revision: row.expected_revision!,
    enabled: true,
  };
  const card = {
    messageId: row.message_id,
    approvalId: row.approval_id,
    threadId: row.thread_id,
    chatClearedAt: row.chat_cleared_at,
    kind: 'schedulePause' as const,
    account: '',
    recipients: [],
    subject: before.title,
    body: '',
    scheduleTarget: target,
  };
  const digest = createHash('sha256')
    .update(JSON.stringify([card, row.action, row.args, row.instruction_change]))
    .digest('hex');
  return { ...card, digest };
}

export function cedarApprovalReview(row: CedarApprovalRow) {
  if (row.action === cedarCalendarCreateAction) return cedarCalendarCreateReview(row);
  if (row.action === cedarCalendarDeleteAction || row.action === cedarCalendarPatchAction)
    return cedarCalendarReview(row);
  if (
    row.action === cedarDeleteMessageAction ||
    row.action === cedarDeleteDraftAction ||
    isCedarGmailTrashAction(row.action) ||
    row.action === cedarGmailLabelAction
  )
    return cedarGmailItemReview(row);
  const kind =
    row.action === cedarDraftAction
      ? 'gmailDraft'
      : row.action === cedarSendAction
        ? 'gmailSend'
        : undefined;
  if (!kind) return;
  const args = plaintextEmailArgs.safeParse(row.args);
  const details = draftDetails.safeParse(row.details);
  if (!args.success || !details.success) return;
  const email = args.data;
  const { account, verifiedBinding } = details.data;
  const card = {
    messageId: row.message_id,
    approvalId: row.approval_id,
    threadId: row.thread_id,
    chatClearedAt: row.chat_cleared_at,
    kind,
    account: account.identity,
    recipients: [email.recipient_email, ...(email.extra_recipients ?? [])],
    subject: email.subject,
    body: email.body,
  };
  if (![card.account, ...card.recipients, card.subject, card.body].every(safeReviewField)) return;
  const digest = createHash('sha256')
    .update(JSON.stringify([card, email, verifiedBinding]))
    .digest('hex');
  return { card: { ...card, digest }, connectionId: email.connectionId, verifiedBinding };
}

const calendarReference = z.string().regex(/^[A-Za-z0-9_@.+#-]{1,254}$/u);
const eventTime = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .refine((s) => s.length <= 64);
const zone = z.string().regex(/^[A-Za-z0-9_+/:.-]{1,100}$/u);
const response = z.enum(['accepted', 'declined', 'tentative']);
const calendarGuestUpdates = z.enum(['all', 'externalOnly', 'none']);
const calendarArgs = z.object({
  connectionId: z.uuid(),
  event_id: calendarReference,
  calendar_id: calendarReference.optional(),
  send_updates: calendarGuestUpdates.optional(),
});
const calendarRsvpArgs = calendarArgs
  .extend({
    calendar_id: z.literal('primary').optional(),
    rsvp_response: response,
  })
  .strict();
const calendarRenameArgs = calendarArgs
  .extend({
    summary: header
      .max(300)
      .refine((title) => title === title.trim() && !title.includes('[truncated]')),
  })
  .strict();

type CalendarDetailField = 'description' | 'location';

function safeCalendarDetail(value: string, field: CalendarDetailField) {
  const lines = value.split('\n');
  if (
    !value ||
    value !== value.trim() ||
    Buffer.byteLength(value) > (field === 'description' ? 4000 : 300) ||
    (field === 'location' && lines.length !== 1) ||
    /[<>]|\[truncated\]/iu.test(value) ||
    !lines.every(
      (line) =>
        line === '' ||
        (line === line.trim() &&
          !/[\u2800\p{Cs}\p{Default_Ignorable_Code_Point}]/u.test(line) &&
          safePlainApprovalField(line)),
    )
  )
    return false;
  if (!value.includes('&')) return true;
  const [node, extra] = parseFragment(value).childNodes;
  return !extra && node?.nodeName === '#text' && 'value' in node && node.value === value;
}

const calendarDescription = z.string().refine((value) => safeCalendarDetail(value, 'description'));
const calendarLocation = z.string().refine((value) => safeCalendarDetail(value, 'location'));
const calendarDetailArgs = calendarArgs
  .extend({ calendar_id: calendarReference, send_updates: calendarGuestUpdates })
  .strict();
const calendarDetailsArgs = z.union([
  calendarDetailArgs.extend({ description: calendarDescription }),
  calendarDetailArgs.extend({ location: calendarLocation }),
]);
const calendarVerifiedDetail = z.discriminatedUnion('field', [
  z.object({ field: z.literal('description'), current: calendarDescription.nullable() }).strict(),
  z.object({ field: z.literal('location'), current: calendarLocation.nullable() }).strict(),
]);

export function cedarCalendarDetailField(action: string, args: unknown) {
  if (action !== cedarCalendarPatchAction) return;
  const proposal = calendarDetailsArgs.safeParse(args);
  if (proposal.success) return 'description' in proposal.data ? 'description' : 'location';
}

export function cedarCalendarCurrentDetail(result: unknown, field: CalendarDetailField) {
  const item = z
    .object({ data: z.record(z.string(), z.unknown()).optional() })
    .loose()
    .safeParse(result);
  if (!item.success) return;
  const event = item.data.data ?? item.data;
  if (typeof event.summary === 'string' && event.summary !== event.summary.trim()) return;
  const parsed = calendarVerifiedDetail.safeParse({ field, current: event[field] ?? null });
  if (parsed.success) return parsed.data;
}

export function cedarCalendarSavedDetail(action: string, args: unknown, saved: unknown) {
  const field = cedarCalendarDetailField(action, args);
  const parsed = calendarVerifiedDetail.safeParse(saved);
  if (field && parsed.success && parsed.data.field === field) return parsed.data;
}

const patchEventTime = z.union([
  z.iso.date(),
  z.iso
    .datetime({ offset: true })
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u),
]);
const patchZone = zone.refine((value) => {
  if (!/^[A-Za-z]/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
});
const calendarCreateArgs = z
  .object({
    connectionId: z.uuid(),
    calendar_id: calendarReference.optional(),
    summary: header.max(300),
    description: z
      .string()
      .refine((text) => Buffer.byteLength(text) <= 4000)
      .optional(),
    location: header.max(300).optional(),
    attendees: z.array(z.email().max(320)).max(12).optional(),
    send_updates: z.enum(['all', 'externalOnly', 'none']).optional(),
    create_meeting_room: z.boolean().optional(),
    exclude_organizer: z.boolean().optional(),
    visibility: z.enum(['default', 'public', 'private', 'confidential']).optional(),
    transparency: z.enum(['opaque', 'transparent']).optional(),
    guestsCanModify: z.boolean().optional(),
    guestsCanInviteOthers: z.boolean().optional(),
    guestsCanSeeOtherGuests: z.boolean().optional(),
    eventType: z.literal('default').optional(),
  })
  .strict();
const timedCreateValue = z.iso
  .datetime({ offset: true, local: true })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/u);
const calendarCreateInput = z.union([
  calendarCreateArgs.extend({ start_date: z.iso.date(), end_date: z.iso.date() }),
  calendarCreateArgs.extend({
    start_datetime: timedCreateValue,
    end_datetime: timedCreateValue,
    timezone: patchZone.optional(),
  }),
  calendarCreateArgs.extend({
    start_datetime: timedCreateValue,
    timezone: patchZone.optional(),
    event_duration_hour: z.number().int().min(0).max(720).optional(),
    event_duration_minutes: z.number().int().min(0).max(59).optional(),
  }),
]);

function createEventTime(value: string, timeZone: string) {
  if (/(?:Z|[+-]\d{2}:\d{2})$/u.test(value))
    return Number.isFinite(Date.parse(value)) && !value.endsWith('-00:00') ? value : undefined;
  const match = Date.parse(value + 'Z');
  if (!Number.isFinite(match)) return;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const localSecond = (stamp: number) => {
    const fields = Object.fromEntries(
      formatter.formatToParts(stamp).map(({ type, value }) => [type, value]),
    );
    return Date.parse(
      `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}:${fields.second}Z`,
    );
  };
  const candidates = new Set<number>();
  for (const hours of [-48, -24, 0, 24, 48]) {
    const probe = Math.floor(match / 1000) * 1000 + hours * 3600_000;
    const candidate = match + probe - localSecond(probe);
    if (localSecond(candidate) === Math.floor(match / 1000) * 1000) candidates.add(candidate);
  }
  return candidates.size === 1 ? new Date([...candidates][0]!).toISOString() : undefined;
}

export function cedarCalendarCreateProposal(args: unknown) {
  const parsed = calendarCreateInput.safeParse(args);
  if (!parsed.success) return;
  const input = parsed.data;
  const body = input.description ?? '';
  if (
    !safePlainApprovalField(input.summary) ||
    input.summary !== input.summary.trim() ||
    (input.location !== undefined && !safePlainApprovalField(input.location)) ||
    ![input.calendar_id ?? 'primary', ...(input.attendees ?? [])].every(safeReviewField) ||
    /[<>\p{Cf}\p{Zl}\p{Zp}]/u.test(body) ||
    /\p{Cc}/u.test(body.replaceAll('\n', '')) ||
    !safeReviewField(body) ||
    !body.split('\n').every((line) => !line.trim() || safePlainApprovalField(line))
  )
    return;
  const allDay = 'start_date' in input;
  const timeZone = allDay ? undefined : (input.timezone ?? 'UTC');
  const startsAt = allDay ? input.start_date : createEventTime(input.start_datetime, timeZone!);
  if (!startsAt) return;
  const startStamp = Date.parse(startsAt);
  const durationMinutes =
    'start_datetime' in input && !('end_datetime' in input)
      ? (input.event_duration_hour ?? 0) * 60 + (input.event_duration_minutes ?? 30)
      : undefined;
  if (durationMinutes !== undefined && (durationMinutes < 1 || durationMinutes > 43200)) return;
  const endsAt = allDay
    ? input.end_date
    : 'end_datetime' in input
      ? createEventTime(input.end_datetime, timeZone!)
      : new Date(startStamp + durationMinutes! * 60_000).toISOString();
  if (
    !endsAt ||
    !(startStamp < Date.parse(endsAt)) ||
    (!allDay && !timedCreateValue.safeParse(endsAt).success)
  )
    return;
  const common = {
    ...calendarCreateArgs.strip().parse(input),
    calendar_id: input.calendar_id ?? 'primary',
    send_updates: input.send_updates ?? 'all',
    create_meeting_room: input.create_meeting_room ?? true,
    exclude_organizer: input.exclude_organizer ?? false,
    visibility: input.visibility ?? 'default',
    transparency: input.transparency ?? 'opaque',
    guestsCanModify: input.guestsCanModify ?? false,
    guestsCanInviteOthers: input.guestsCanInviteOthers ?? true,
    guestsCanSeeOtherGuests: input.guestsCanSeeOtherGuests ?? true,
  };
  return {
    input: {
      ...common,
      ...(allDay
        ? { start_date: startsAt, end_date: endsAt }
        : { start_datetime: startsAt, end_datetime: endsAt, timezone: timeZone }),
    },
    body,
    creation: {
      calendarId: common.calendar_id,
      allDay,
      startsAt,
      endsAt,
      ...(timeZone ? { timeZone } : {}),
      ...(input.location ? { location: input.location } : {}),
      notifications: common.send_updates,
      createMeetingRoom: common.create_meeting_room,
      excludeOrganizer: common.exclude_organizer,
      visibility: common.visibility,
      transparency: common.transparency,
      guestsCanModify: common.guestsCanModify,
      guestsCanInviteOthers: common.guestsCanInviteOthers,
      guestsCanSeeOtherGuests: common.guestsCanSeeOtherGuests,
    },
  };
}

function cedarCalendarCreateReview(row: CedarApprovalRow) {
  const proposal = cedarCalendarCreateProposal(row.args);
  const details = draftDetails
    .extend({
      verifiedCalendarCreation: z.literal(true),
      verifiedInstructionRevision: z.object({ rules: z.string() }).passthrough(),
    })
    .safeParse(row.details);
  if (
    !proposal ||
    !isDeepStrictEqual(proposal.input, row.args) ||
    !details.success ||
    !safeReviewField(details.data.account.identity)
  )
    return;
  const { input, body, creation } = proposal;
  const { account, verifiedBinding, verifiedInstructionRevision } = details.data;
  const card = {
    messageId: row.message_id,
    approvalId: row.approval_id,
    threadId: row.thread_id,
    chatClearedAt: row.chat_cleared_at,
    kind: 'calendarCreateEvent',
    account: account.identity,
    recipients: input.attendees ?? [],
    subject: input.summary,
    body,
    calendarCreation: creation,
  };
  const digest = createHash('sha256')
    .update(JSON.stringify([card, input, verifiedBinding, verifiedInstructionRevision]))
    .digest('hex');
  return { card: { ...card, digest }, connectionId: input.connectionId, verifiedBinding };
}
const calendarRescheduleArgs = calendarArgs
  .extend({
    start_time: patchEventTime,
    end_time: patchEventTime,
    timezone: patchZone.optional(),
  })
  .strict();
const calendarDetails = draftDetails.extend({
  verifiedCalendarRevision: z.string().regex(/^[a-f0-9]{64}$/u),
  verifiedCalendarDetail: calendarVerifiedDetail.optional(),
  verifiedInstructionRevision: z.object({ rules: z.string() }).passthrough(),
  target: z
    .object({
      eventId: calendarReference,
      title: header.max(300),
      startsAt: eventTime,
      endsAt: eventTime,
      allDay: z.boolean(),
      endExclusive: z.literal(true),
      timeZone: zone.optional(),
      endTimeZone: zone.optional(),
      scope: z.enum(['event', 'occurrence']),
      seriesId: calendarReference.optional(),
      originalStartsAt: eventTime.optional(),
      originalTimeZone: zone.optional(),
      currentResponse: response.or(z.literal('needsAction')).optional(),
    })
    .strict(),
});

function cedarCalendarReview(row: CedarApprovalRow) {
  const deleting = row.action === cedarCalendarDeleteAction;
  const args = (
    deleting
      ? calendarArgs.strict()
      : z.union([calendarRsvpArgs, calendarRenameArgs, calendarRescheduleArgs, calendarDetailsArgs])
  ).safeParse(row.args);
  const details = calendarDetails.safeParse(row.details);
  if (!args.success || !details.success) return;
  const {
    account,
    target,
    verifiedBinding,
    verifiedCalendarRevision,
    verifiedCalendarDetail,
    verifiedInstructionRevision,
  } = details.data;
  const input = args.data;
  const detail =
    'description' in input && typeof input.description === 'string'
      ? { field: 'description', proposed: input.description }
      : 'location' in input && typeof input.location === 'string'
        ? { field: 'location', proposed: input.location }
        : undefined;
  const rsvp = 'rsvp_response' in input ? input.rsvp_response : undefined;
  const newTitle =
    'summary' in input && typeof input.summary === 'string' ? input.summary : undefined;
  const timing = 'start_time' in input ? calendarRescheduleArgs.safeParse(input) : undefined;
  const newTiming = timing?.success
    ? {
        startsAt: timing.data.start_time,
        endsAt: timing.data.end_time,
        ...(timing.data.timezone ? { timeZone: timing.data.timezone } : {}),
      }
    : undefined;
  if (
    target.eventId !== input.event_id ||
    target.title.includes('[truncated]') ||
    (target.scope === 'occurrence'
      ? !target.seriesId || !target.originalStartsAt
      : target.seriesId || target.originalStartsAt || target.originalTimeZone) ||
    [target.startsAt, target.endsAt, target.originalStartsAt].some(
      (time) => time && (time.length === 10) !== target.allDay,
    ) ||
    (target.allDay && (target.timeZone || target.endTimeZone || target.originalTimeZone)) ||
    (rsvp && !target.currentResponse) ||
    (detail &&
      (!verifiedCalendarDetail ||
        verifiedCalendarDetail.field !== detail.field ||
        detail.proposed.normalize('NFC') === verifiedCalendarDetail.current?.normalize('NFC') ||
        !safeCalendarDetail(account.identity, 'location') ||
        !safeCalendarDetail(target.title, 'location'))) ||
    (newTitle !== undefined &&
      (newTitle.normalize('NFC') === target.title.normalize('NFC') ||
        !safePlainApprovalField(target.title) ||
        !safePlainApprovalField(newTitle))) ||
    (newTiming &&
      (!safePlainApprovalField(target.title) ||
        (target.allDay && newTiming.timeZone) ||
        [newTiming.startsAt, newTiming.endsAt].some(
          (time) => (time.length === 10) !== target.allDay,
        ) ||
        !(Date.parse(newTiming.startsAt) < Date.parse(newTiming.endsAt)) ||
        (Date.parse(newTiming.startsAt) === Date.parse(target.startsAt) &&
          Date.parse(newTiming.endsAt) === Date.parse(target.endsAt))))
  )
    return;
  const { title, endExclusive, currentResponse, ...event } = target;
  const calendarTarget = {
    ...event,
    calendarId: input.calendar_id ?? 'primary',
    notifications: input.send_updates ?? 'default',
    ...(rsvp ? { rsvp, currentResponse } : {}),
    ...(newTitle ? { newTitle } : {}),
    ...(newTiming ? { newTiming } : {}),
    ...(detail && verifiedCalendarDetail
      ? { details: { current: verifiedCalendarDetail.current, proposed: detail.proposed } }
      : {}),
  };
  if (
    ![account.identity, title, ...Object.values(calendarTarget)].every(
      (field) => typeof field !== 'string' || safeReviewField(field),
    )
  )
    return;
  const card = {
    messageId: row.message_id,
    approvalId: row.approval_id,
    threadId: row.thread_id,
    chatClearedAt: row.chat_cleared_at,
    kind: detail
      ? detail.field === 'description'
        ? 'calendarUpdateDescription'
        : 'calendarUpdateLocation'
      : deleting
        ? 'calendarDeleteEvent'
        : newTitle
          ? 'calendarRenameEvent'
          : newTiming
            ? 'calendarRescheduleEvent'
            : 'calendarRsvp',
    account: account.identity,
    recipients: [],
    subject: title,
    body: '',
    calendarTarget,
  };
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        card,
        input,
        verifiedBinding,
        verifiedCalendarRevision,
        verifiedInstructionRevision,
      ]),
    )
    .digest('hex');
  return { card: { ...card, digest }, connectionId: input.connectionId, verifiedBinding };
}

function cedarGmailItemReview(row: CedarApprovalRow) {
  const draft = row.action === cedarDeleteDraftAction;
  const trash = isCedarGmailTrashAction(row.action);
  const restore = row.action === cedarGmailRestoreAction;
  const labels = row.action === cedarGmailLabelAction;
  const change = labels ? gmailLabelChange(row.args) : undefined;
  if (labels && !change) return;
  const parsed = (draft ? draftDeleteArgs : gmailMessageArgs).safeParse(row.args);
  const args = change?.input ?? (parsed.success ? parsed.data : undefined);
  const details = draftDetails
    .extend({
      target: change
        ? z.object({ messageId: gmailItemId, hadLabel: z.literal(change.hadLabel) }).strict()
        : draft
          ? deletionMetadata.extend({ draftId: gmailItemId }).strict()
          : deletionMetadata
              .extend({
                messageId: gmailItemId,
                ...(trash ? { inTrash: z.literal(restore) } : {}),
              })
              .strict(),
      verifiedDraftMessageId: gmailItemId.optional(),
      verifiedGmailTrash: z.literal(true).optional(),
      verifiedGmailLabel: z.literal(true).optional(),
    })
    .safeParse(row.details);
  if (!args || !details.success) return;
  const {
    target,
    account,
    verifiedBinding,
    verifiedDraftMessageId,
    verifiedGmailTrash,
    verifiedGmailLabel,
  } = details.data;
  const reference = 'draftId' in target ? target.draftId : target.messageId;
  const requested = 'draft_id' in args ? args.draft_id : args.message_id;
  if (
    reference !== requested ||
    (draft && !verifiedDraftMessageId) ||
    (trash && !verifiedGmailTrash) ||
    (labels && !verifiedGmailLabel)
  )
    return;
  const { subject = '', from, to, cc, bcc } = deletionMetadata.parse(target);
  if (!labels && (draft ? !subject && !to && !cc && !bcc : !subject && !from && !to && !cc && !bcc))
    return;
  const fields = [account.identity, subject, from, to, cc, bcc].filter(
    (field) => field !== undefined,
  );
  if (
    !fields.every(
      (field) =>
        !field.endsWith(' [truncated]') &&
        ((trash || labels) && field ? safePlainApprovalField(field) : safeReviewField(field)),
    )
  )
    return;
  const card = {
    messageId: row.message_id,
    approvalId: row.approval_id,
    threadId: row.thread_id,
    chatClearedAt: row.chat_cleared_at,
    kind:
      change?.kind ??
      (draft
        ? 'gmailDeleteDraft'
        : trash
          ? restore
            ? 'gmailRestoreMessage'
            : 'gmailTrashMessage'
          : 'gmailDeleteMessage'),
    account: account.identity,
    recipients: [],
    subject,
    body: '',
    deletionTarget: { reference, from, to, cc, bcc },
  };
  const digest = createHash('sha256')
    .update(JSON.stringify([card, args, verifiedBinding, verifiedDraftMessageId ?? null]))
    .digest('hex');
  return { card: { ...card, digest }, connectionId: args.connectionId, verifiedBinding };
}
