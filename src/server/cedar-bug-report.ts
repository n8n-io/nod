import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { cedarChannel } from '../shared/cedar-channel.ts';
import { channelText } from './channel-text.ts';
import { publicText, safePlainApprovalField } from './communication.ts';
import { chatClearMarkerSql } from './turn-chain.ts';

export interface CedarBugReportScope {
  messageId: string;
  threadId: string;
  chatClearedAt: string | null;
}

export interface CedarBugReportDraft {
  id: string;
  summary: string;
}

export interface CedarBugReportReview extends CedarBugReportScope {
  summary: string;
  recipient: string;
  digest: string;
}

export async function readCedarBugReports(
  database: Pick<Pool, 'query'>,
  ownerId: string,
  scope: Omit<CedarBugReportScope, 'messageId'> & { messageId?: string },
) {
  const { rows } = await database.query<CedarBugReportDraft & { messageId: string; text: string }>(
    `SELECT d.id,d.summary,m.id AS "messageId",m.text
     FROM messages m
     JOIN feedback_drafts d ON d.owner_id=m.owner_id AND d.thread_id=m.thread_id
       AND d.id::text=m.presentation->>'draftId' AND d.summary=m.presentation->>'summary'
     JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
     JOIN channel_outbox o ON o.message_id=m.id AND o.state='sent' AND o.provider_message_ids=ARRAY[m.id::text]
     JOIN channel_inbox i ON i.source_id=o.source_id AND i.owner_id=m.owner_id
       AND i.conversation_thread_id=m.thread_id AND i.thread_id=m.thread_id::text
     JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id AND u.thread_id=m.thread_id AND u.channel=i.channel
     WHERE m.owner_id=$1 AND m.thread_id=$2 AND ($3::uuid IS NULL OR m.id=$3)
       AND m.role='assistant' AND m.hidden_at IS NULL
       AND m.presentation->>'type'='bug-report' AND m.attachments='[]'::jsonb AND o.approval_delivery IS NULL
       AND th.archived_at IS NULL AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $4::text
       AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
       AND i.provider=$5 AND i.account_id=$6 AND i.sender_id=$7 AND i.state='submitted'
       AND u.handoff_browser_id IS NULL AND u.waiting_reason IS DISTINCT FROM 'credentials'
     ORDER BY m.created_at DESC,m.id DESC LIMIT 20`,
    [
      ownerId,
      scope.threadId,
      scope.messageId ?? null,
      scope.chatClearedAt,
      cedarChannel.id,
      cedarChannel.accountId,
      cedarChannel.senderId,
    ],
  );
  return rows.flatMap(({ text, ...draft }) => {
    const visible = channelText(text);
    return visible.secureAction || visible.artifact || publicText(text) !== text ? [] : [draft];
  });
}

function visibleRecipient(value: string | null) {
  if (value === 'n8n') return 'n8n';
  if (!value || value.length > 253 || !/^[a-z0-9.:[\]-]+$/i.test(value)) return;
  try {
    const host = new URL(`https://${value}`).host;
    if (host === value) return host;
  } catch {
    return;
  }
}

export function cedarBugReportReview(
  generation: string,
  scope: CedarBugReportScope,
  draft: CedarBugReportDraft,
  recipient: string | null,
): CedarBugReportReview | undefined {
  const destination = visibleRecipient(recipient);
  const { summary } = draft;
  if (
    !destination ||
    !summary ||
    summary !== summary.trim() ||
    summary.length > 4000 ||
    !summary.split('\n').every((line) => !line || safePlainApprovalField(line)) ||
    publicText(summary) !== summary ||
    channelText(summary).text !== summary
  )
    return;
  const { threadId, chatClearedAt, messageId } = scope;
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        generation,
        threadId,
        chatClearedAt,
        messageId,
        draft.id,
        destination,
        summary,
      ]),
    )
    .digest('hex');
  return { messageId, threadId, chatClearedAt, summary, recipient: destination, digest };
}
