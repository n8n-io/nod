import {
  presentationAttachments,
  presentationImages,
  presentationSchema,
  type Presentation,
  type ScheduleRunPresentation,
} from '../shared/presentation.ts';
import { answerChoicesSchema, type AnswerChoices } from '../shared/answer-choices.ts';
import { modelFailureAdvice, modelFailureReason } from '../shared/model-quota.ts';
import { appPages } from '../shared/app-links.ts';
import { errorCode } from '../shared/error-code.ts';
import { loopbackHost } from '../shared/loopback.ts';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { pool } from './db.ts';
import { afterCommit, transaction } from './transaction.ts';
import { laterSupersedingTurnSql, turnChainSql } from './turn-chain.ts';
import { ownerId } from './config.ts';
import { artifactView } from './artifacts.ts';
import type { Artifact } from '../shared/contracts.ts';
import { ModelRequestError } from '../ports/agent.ts';
import { type CaptureAnalytics } from './analytics.ts';
import { attachmentKind } from '../shared/attachment-kind.ts';
import { spendingLimitReached, spendingLimitText } from './ledger.ts';
import type { ExecutionEvent } from '../shared/execution.ts';
import { modelProviderNames } from '../shared/models.ts';
import { lockKey } from './locks.ts';
import { redactSecretText } from './redaction.ts';
import type { ThreadDependencies } from './turn-context.ts';

export const rasterTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

export const ownerStarted = (turn = 'u') => `${turn}.source IN ('user','task','resume')`;

export interface TurnRef {
  scheduledRun?: boolean;
  threadId: string;
  turnId: string;
  browserId?: string;
  taskMessageId?: string;
  chat?: string | null;
  workspaceDir?: string;
}

export async function turnChat(turnId?: string | null, database: Pool | PoolClient = pool) {
  if (!turnId) return null;
  const { rows } = await database.query<{ bot_id: string | null }>(
    'SELECT bot_id FROM turns WHERE id=$1 AND owner_id=$2',
    [turnId, ownerId],
  );
  return rows[0]?.bot_id ?? null;
}

export async function activeThread(database: Pool | PoolClient = pool, owner = ownerId) {
  const select = () =>
    database.query('SELECT id FROM threads WHERE owner_id=$1 AND archived_at IS NULL', [owner]);
  const found = await select();
  if (found.rows[0]) return found.rows[0] as { id: string };
  await database.query(
    'INSERT INTO threads(id,owner_id) VALUES($1,$2) ON CONFLICT (owner_id) WHERE archived_at IS NULL DO NOTHING',
    [randomUUID(), owner],
  );
  return (await select()).rows[0] as { id: string };
}

export async function lockThread(client: PoolClient, owner = ownerId) {
  await lockKey(client, `thread:${owner}`);
  return activeThread(client, owner);
}

export function httpError(message: string, statusCode = 409) {
  return Object.assign(new Error(message), { statusCode });
}

export async function insertEvent(
  client: PoolClient,
  turnId: string,
  type: string,
  summary: string,
  event?: ExecutionEvent,
) {
  await client.query(
    'INSERT INTO turn_events(id,turn_id,type,summary,run_id,parent_run_id,session_id,browser_id,call_id,site,command,detail) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [
      randomUUID(),
      turnId,
      type,
      summary,
      event?.execution.runId ?? null,
      event?.execution.parentRunId ?? null,
      event?.execution.sessionId ?? null,
      event?.execution.browserId ?? null,
      event?.callId ?? null,
      event?.site ?? null,
      event?.command ?? null,
      event?.detail ?? null,
    ],
  );
}

export async function assertReplyTarget(
  client: PoolClient,
  threadId: string,
  messageId?: string,
  lock = false,
  botId?: string | null,
) {
  if (!messageId) return;
  const target = await client.query<{ bot_id: string | null; parent_bot_id: string | null }>(
    `SELECT m.bot_id,
      (SELECT p.bot_id FROM messages p WHERE p.id=m.reply_to_message_id AND p.owner_id=m.owner_id AND p.thread_id=m.thread_id AND p.hidden_at IS NULL AND m.turn_id IS NULL AND m.role='assistant') AS parent_bot_id
     FROM messages m WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND m.hidden_at IS NULL${lock ? ' FOR SHARE' : ''}`,
    [messageId, ownerId, threadId],
  );
  if (!target.rowCount) throw httpError('The reply is unavailable in this conversation.', 404);
  const row = target.rows[0]!;
  if (
    botId !== undefined &&
    row.bot_id !== botId &&
    !(row.bot_id === null && row.parent_bot_id === botId)
  )
    throw Object.assign(httpError('That message belongs to another chat.', 409), {
      code: 'chat_mismatch',
    });
}

export async function insertBugReportDraft(
  client: PoolClient,
  turn: TurnRef,
  text: string,
  summary: string,
  streamId?: string,
) {
  const draftId = randomUUID();
  await client.query(
    'INSERT INTO feedback_drafts(id,owner_id,thread_id,summary) VALUES($1,$2,$3,$4)',
    [draftId, ownerId, turn.threadId, summary],
  );
  return insertAssistantMessage(client, turn, text, [], streamId, undefined, {
    version: 1,
    title: 'Bug report for the Nod team',
    sources: [],
    type: 'bug-report',
    draftId,
    summary,
  });
}

export async function validatePresentationImages(
  client: PoolClient,
  ownerId: string,
  threadId: string,
  visual: Presentation,
) {
  const images = presentationImages(visual);
  if (!images.length) return [];
  const rows = (
    await client.query(
      'SELECT * FROM artifacts WHERE id=ANY($1::uuid[]) AND owner_id=$2 AND thread_id=$3',
      [[...new Set(images.map((image) => image.artifactId.toLowerCase()))], ownerId, threadId],
    )
  ).rows;
  const owned = new Map(rows.map((row) => [row.id, row]));
  for (const image of images) {
    const stored = owned.get(image.artifactId.toLowerCase());
    if (!stored || !rasterTypes.has(stored.mime_type))
      throw new Error('The presentation image is unavailable in this conversation.');
    image.artifactId = stored.id;
  }
  return rows;
}

async function assertPassTarget(
  client: Pick<PoolClient, 'query'>,
  target: string,
  chat: string | null,
) {
  if (target.toLowerCase() === chat?.toLowerCase())
    throw new Error('A pass card names another bot from bots, not this chat.');
  const found = await client.query(
    'SELECT 1 FROM bots WHERE id=$1 AND owner_id=$2 AND archived_at IS NULL',
    [target, ownerId],
  );
  if (!found.rowCount)
    throw new Error('A pass card names a bot from bots. That bot does not exist.');
}

export async function insertAssistantMessage(
  client: PoolClient,
  turn: TurnRef,
  text: string,
  attachments: Artifact[] = [],
  streamId?: string,
  replyToMessageId?: string | null,
  presentation?: Presentation,
  answerChoices?: AnswerChoices,
  analytics?: CaptureAnalytics,
) {
  const visual =
    presentation === undefined
      ? streamId?.includes('failure:')
        ? undefined
        : await scheduleRunNotice(client, turn.turnId, { outcome: 'ran' })
      : presentationSchema.parse(presentation);
  const choices =
    answerChoices === undefined ? undefined : answerChoicesSchema.parse(answerChoices);
  if (choices) {
    const waiting = await client.query(
      `SELECT 1 FROM turns WHERE id=$1 AND owner_id=$2 AND thread_id=$3
        AND status='waiting' AND waiting_reason='question' AND handoff_browser_id IS NULL`,
      [turn.turnId, ownerId, turn.threadId],
    );
    if (!waiting.rowCount || !text.trim()) throw new Error('Choices require a waiting question.');
  }
  if (!text.trim() && !attachments.length && !visual)
    throw new Error('A message needs text, an attachment or a presentation.');
  if (visual) {
    const rows = await validatePresentationImages(client, ownerId, turn.threadId, visual);
    if (rows.length) {
      const attached = new Map(attachments.map((item) => [item.id, item]));
      const sharedIds = new Set(presentationAttachments(visual).map((image) => image.artifactId));
      for (const row of rows) {
        if (!sharedIds.has(row.id)) continue;
        attached.set(row.id, {
          ...artifactView(row),
          ...(attached.get(row.id)?.source ? { source: attached.get(row.id)!.source } : {}),
        });
      }
      attachments = [...attached.values()];
    }
  }
  if (replyToMessageId === undefined) replyToMessageId = turn.taskMessageId ?? null;
  const botId = turn.chat !== undefined ? turn.chat : await turnChat(turn.turnId, client);
  if (visual?.type === 'pass') await assertPassTarget(client, visual.botId, botId);
  if (replyToMessageId)
    await assertReplyTarget(client, turn.threadId, replyToMessageId, false, botId);
  const id = randomUUID();
  await client.query(
    'INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,attachments,stream_id,reply_to_message_id,presentation,answer_choices,bot_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [
      id,
      ownerId,
      'assistant',
      text,
      turn.threadId,
      turn.turnId,
      JSON.stringify(attachments),
      streamId ?? null,
      replyToMessageId ?? null,
      visual ? JSON.stringify(visual) : null,
      choices ? JSON.stringify(choices) : null,
      botId,
    ],
  );
  if (analytics) {
    const kinds = new Map<NonNullable<ReturnType<typeof attachmentKind>> | 'file', number>();
    for (const attachment of new Map(attachments.map((item) => [item.id, item])).values()) {
      const kind = attachmentKind(attachment.mimeType, attachment.name) ?? 'file';
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    afterCommit(client, () => {
      if (visual && visual.type !== 'bug-report' && visual.type !== 'schedule-run')
        analytics({
          event: 'output_created',
          properties: { presentation_kind: visual.type, count: 1 },
        });
      for (const [artifact_kind, count] of kinds)
        analytics({ event: 'output_created', properties: { artifact_kind, count } });
    });
  }
  return id;
}

export async function withdraw(
  client: PoolClient,
  turnIds: string[],
  { wholeRequest = false, requireOwnerWords = true, preserveShared = true } = {},
) {
  if (!turnIds.length) return;
  await client.query(
    `WITH RECURSIVE line(id,parent,session_id,start) AS (
       SELECT id,parent_turn_id,session_id,id FROM turns WHERE owner_id=$2 AND id=ANY($1::uuid[])
       UNION
       SELECT p.id,p.parent_turn_id,p.session_id,l.start FROM line l
       JOIN turns p ON $3 AND p.id=l.parent AND p.owner_id=$2 AND p.session_id=l.session_id),
     targets AS (
       SELECT id,start FROM line
       UNION ALL
       SELECT a.id,l.start FROM line l JOIN turns a ON a.parent_turn_id=l.id AND a.owner_id=$2 AND a.session_id=l.session_id
       WHERE a.source IN ('user','task') AND a.status='succeeded' AND a.started_at IS NULL AND a.message_id IS NOT NULL)
     UPDATE turns t SET withdrawn=true FROM targets l
     WHERE t.id=l.id AND t.owner_id=$2
       AND (NOT $4 OR EXISTS(SELECT 1 FROM targets said JOIN turns c ON c.id=said.id WHERE said.start=l.start
         AND (c.message_id IS NOT NULL OR EXISTS(SELECT 1 FROM messages m WHERE m.owner_id=c.owner_id AND m.turn_id=c.id AND m.role='user'))))
       AND (NOT $5 OR t.source<>'task' OR NOT EXISTS(SELECT 1 FROM tasks d
         WHERE d.id=t.session_id AND d.owner_id=t.owner_id AND d.main_message_id IS NOT NULL
           AND (d.source_message_id=t.message_id OR EXISTS(SELECT 1 FROM turns sibling
             WHERE sibling.owner_id=t.owner_id AND sibling.message_id=t.message_id AND sibling.task_id<>d.id))))`,
    [turnIds, ownerId, wholeRequest, requireOwnerWords, preserveShared],
  );
}

export async function finishTurn(
  client: PoolClient,
  turnId: string,
  status: string,
  fields: {
    waitingReason?: string;
    error?: string;
    handoffBrowserId?: string;
    contextExhausted?: boolean;
  } = {},
) {
  const updated = await client.query(
    "UPDATE turns SET status=$2,waiting_reason=$3,error=$4,handoff_browser_id=$5,context_exhausted=$6,lease_expires_at=NULL,fence_token=fence_token+1,finished_at=now() WHERE id=$1 AND status='running' RETURNING id",
    [
      turnId,
      status,
      fields.waitingReason ?? null,
      fields.error ?? null,
      fields.handoffBrowserId ?? null,
      fields.contextExhausted ?? false,
    ],
  );
  if (updated.rowCount)
    await insertEvent(
      client,
      turnId,
      status,
      status === 'succeeded'
        ? 'Turn finished.'
        : status === 'waiting'
          ? 'Waiting for your input.'
          : (fields.error ?? status),
    );
  return Boolean(updated.rowCount);
}

export const interrupted = 'Interrupted.';

export function interruption(paused: boolean, desktop: boolean | undefined) {
  if (!paused)
    return {
      reason: 'It stopped partway because Nod was closed or restarted while it was running',
    };
  return desktop
    ? {
        reason:
          'It stopped partway because Nod was paused for more than a minute, usually because this computer went to sleep',
        link: 'server' as const,
      }
    : { reason: 'It stopped partway because Nod was paused for more than a minute' };
}

export const inactivityLimitCause = {
  reason: 'It made no progress for 30 minutes and was stopped',
};

export const runtimeLimitCause = {
  reason: 'It reached the 4-hour limit for one run and was stopped',
};

const offlineCause =
  /\(transport cause: (ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN)\)\s*\[request phase: [^\]]*\]$/;

export const offlineHint = `Scheduled tasks run only while this computer is awake and online. To keep them running while it sleeps, [run Nod on a server](https://nod.n8n.io/docs/deploy/self-host/).`;

export function offlineFailure(error: unknown, provider: string | undefined) {
  if (
    !(error instanceof ModelRequestError) ||
    ['compatible', 'bifrost', 'azure', 'amazon-bedrock'].includes(String(provider))
  )
    return;
  const code = offlineCause.exec(error.message)?.[1];
  if (!code) return;
  const name =
    (modelProviderNames as Record<string, string>)[provider ?? ''] ?? 'the model provider';
  return {
    reason: `Nod couldn't reach ${name} because this computer had no internet connection`,
    code,
  };
}

let scheduleRunsReady = false;

async function scheduleRuns(client: PoolClient) {
  return (scheduleRunsReady ||= Boolean(
    (
      await client.query(
        "SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('schedule_runs') AND attname='model_failed'",
      )
    ).rowCount,
  ));
}

export async function scheduleRunNotice(
  client: PoolClient,
  turnId: string,
  run: Pick<ScheduleRunPresentation, 'outcome' | 'reason' | 'code' | 'link' | 'acted'>,
) {
  if (!(await scheduleRuns(client))) return;
  const row = (
    await client.query<{
      scheduleId: string;
      revision: number;
      title: string;
      dueAt: Date;
      startedAt: Date;
      skipped: ScheduleRunPresentation['skipped'];
      timeZone: string;
      nextRunAt: Date | null;
    }>(
      `UPDATE schedule_runs r SET notice_shown=true FROM turns u, schedules s
       WHERE u.id=$1 AND u.owner_id=$2 AND r.owner_id=u.owner_id AND r.turn_id=u.session_id AND NOT r.notice_shown
         AND s.id=r.schedule_id AND s.owner_id=r.owner_id
         AND ${run.outcome === 'failed' ? 'u.id=u.session_id' : "(jsonb_array_length(r.skipped)>0 OR r.created_at-r.scheduled_for>interval '10 minutes')"}
       RETURNING r.schedule_id AS "scheduleId",r.schedule_revision AS revision,r.title,r.scheduled_for AS "dueAt",r.created_at AS "startedAt",
         r.skipped,r.time_zone AS "timeZone",CASE WHEN s.enabled THEN s.next_run_at END AS "nextRunAt"`,
      [turnId, ownerId],
    )
  ).rows[0];
  if (!row) return;
  return presentationSchema.parse({
    version: 1,
    type: 'schedule-run',
    title: row.title.slice(0, 120).replace(/[\uD800-\uDBFF]$/, ''),
    sources: [],
    scheduleId: row.scheduleId,
    revision: row.revision,
    dueAt: row.dueAt.toISOString(),
    startedAt: row.startedAt.toISOString(),
    skipped: row.skipped,
    timeZone: row.timeZone,
    ...(run.outcome === 'failed' && row.nextRunAt
      ? { nextRunAt: row.nextRunAt.toISOString() }
      : {}),
    ...Object.fromEntries(Object.entries(run).filter(([, value]) => value !== undefined)),
  });
}

export async function tookOutsideAction(turnId: string, threadId: string) {
  return Boolean(
    (
      await pool.query(
        `${turnChainSql()} SELECT 1 FROM chain c JOIN turns x ON x.id=c.id AND x.owner_id=$2
         WHERE x.outside_action_at IS NOT NULL
           OR EXISTS (SELECT 1 FROM approvals a WHERE a.owner_id=$2 AND c.id IN (a.turn_id,a.execution_turn_id)
             AND a.status IN ('executing','uncertain','completed'))
           OR EXISTS (SELECT 1 FROM tasks t WHERE t.owner_id=$2 AND t.turn_id=c.id)
         LIMIT 1`,
        [turnId, ownerId, threadId],
      )
    ).rowCount,
  );
}

export function failureText(error: unknown) {
  let text = error instanceof Error ? error.message || error.name : String(error);
  if (error instanceof ModelRequestError) text = modelFailureReason(text);
  const advice = error instanceof ModelRequestError ? modelFailureAdvice(text) : '';
  const safe = redactSecretText(text).trim().slice(0, 2_000);
  if (!advice || safe.length + advice.length >= 2_000) return safe || 'Unknown error.';
  return `${safe} ${advice}`;
}

export function hostFailure(error: unknown) {
  for (const value of [error, (error as { cause?: unknown } | null | undefined)?.cause]) {
    const { code, address, syscall } = (value ?? {}) as {
      code?: unknown;
      address?: unknown;
      syscall?: unknown;
    };
    if (code === 'ENOSPC' || code === 'EDQUOT')
      return {
        expected: true,
        text: `This computer is out of disk space, so Nod couldn't save its work (${failureText(error)}). Free up some space, then reply to continue.`,
      };
    if (syscall === 'connect' && typeof address === 'string' && loopbackHost(address))
      return {
        expected: false,
        text: `Nod lost the connection to a service it runs on this computer (${failureText(error)}). Restart Nod, then reply to continue. If it keeps happening, restart this computer.`,
      };
  }
}

export function errorType(error: unknown) {
  const name = !(error instanceof Error)
    ? undefined
    : error.name === 'Error'
      ? error.constructor.name
      : error.name;
  return (
    errorCode(error) ??
    (name && name !== 'Error' && /^[A-Z][A-Za-z]{0,39}Error$/.test(name) ? name : undefined)
  );
}

export async function failTurn(
  turnId: string,
  present: ThreadDependencies['present'],
  error = interrupted,
  {
    next,
    failure,
    contextExhausted,
    cause,
    onlyExpired = false,
    expected = false,
    type,
  }: {
    next?: string;
    failure?: 'model' | 'offline' | 'connection_service' | 'preparation_limit' | 'unknown';
    contextExhausted?: boolean;
    cause?: Pick<ScheduleRunPresentation, 'reason' | 'code' | 'link'>;
    onlyExpired?: boolean;
    expected?: boolean;
    type?: string;
  } = {},
) {
  const modelFailure = failure === 'model' || failure === 'offline';
  const failureStream = contextExhausted
    ? 'context-failure'
    : failure === 'offline'
      ? 'offline-failure'
      : modelFailure
        ? 'model-failure'
        : 'failure';
  const turn = await transaction(async (client) => {
    const thread = await lockThread(client);
    const turn = (
      await client.query<{
        thread_id: string;
        owner_started: boolean;
        task_id: string | null;
        work: string | null;
        latest_user_message_id: string | null;
        outside_action: boolean;
        handed_off: boolean;
      }>(
        `${turnChainSql()}, origin AS (
          SELECT u.created_at,u.id FROM turns u JOIN chain c ON c.id=u.id
          ORDER BY u.created_at,u.id LIMIT 1
        ) SELECT u.thread_id,${ownerStarted()} AS owner_started,to_jsonb(u)->>'task_id' AS task_id,
         COALESCE((SELECT t.title FROM tasks t WHERE t.id=(to_jsonb(u)->>'task_id')::uuid AND t.owner_id=u.owner_id),
           CASE WHEN u.source='schedule' THEN split_part(u.prompt,E'\n',1) END) AS work,
         (SELECT m.id FROM messages m LEFT JOIN turns author ON author.id=m.turn_id AND author.owner_id=m.owner_id
          WHERE m.owner_id=$2 AND m.thread_id=u.thread_id AND m.role='user'
            AND (m.turn_id IN (SELECT id FROM chain)
              OR (author.created_at,author.id)<(SELECT created_at,id FROM origin)
              OR (author.id IS NULL AND m.created_at<(SELECT created_at FROM origin)))
          ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS latest_user_message_id
         ,(EXISTS (SELECT 1 FROM turns x JOIN chain c ON c.id=x.id WHERE x.outside_action_at IS NOT NULL)
           OR EXISTS (SELECT 1 FROM approvals a JOIN chain c ON c.id IN (a.turn_id,a.execution_turn_id)
             WHERE a.owner_id=u.owner_id AND a.status IN ('executing','uncertain','completed'))) AS outside_action
         ,(to_jsonb(u)->>'task_id' IS NULL
           AND EXISTS (SELECT 1 FROM messages m JOIN chain c ON c.id=m.turn_id WHERE m.owner_id=$2 AND m.role='user')
           AND NOT EXISTS (SELECT 1 FROM messages m JOIN chain c ON c.id=m.turn_id
             WHERE m.owner_id=$2 AND m.role='user'
               AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.owner_id=$2 AND t.source_message_id=m.id AND t.state='open'))) AS handed_off
         FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.status='running'
           AND (NOT $4::boolean OR (u.lease_expires_at IS NOT NULL AND u.lease_expires_at<=now()))
         FOR UPDATE`,
        [turnId, ownerId, thread.id, onlyExpired],
      )
    ).rows[0];
    if (!turn) return;
    await finishTurn(client, turnId, 'failed', { error, contextExhausted });
    if (modelFailure || failure === 'preparation_limit') await withdraw(client, [turnId]);
    const task = turn.task_id
      ? (
          await client.query(
            'UPDATE tasks SET updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING message_id',
            [turn.task_id, ownerId],
          )
        ).rows[0]
      : undefined;
    return { ...turn, taskMessageId: task?.message_id as string | undefined };
  }, pool);
  if (!turn) return false;
  if (!turn.owner_started && !turn.work) return true;
  if (error === interrupted && turn.handed_off) return true;
  const work = turn.owner_started && !turn.task_id ? undefined : (turn.work ?? undefined);
  const acted = Boolean(turn.outside_action && work && !turn.task_id);
  const advice = [
    next,
    acted &&
      'It may already have done something outside Nod, so check that before you run it again.',
  ]
    .filter(Boolean)
    .join(' ');
  const presented = modelFailure
    ? undefined
    : await present?.(
        turn.thread_id,
        error === interrupted
          ? { kind: 'interrupted', outsideAction: turn.outside_action, ...(work ? { work } : {}) }
          : {
              kind: 'failed',
              error,
              ...(advice ? { next: advice } : {}),
              ...(work ? { work } : {}),
            },
        undefined,
        turnId,
      ).catch(() => undefined);
  const body =
    typeof presented === 'string' && presented.trim()
      ? presented
      : error === interrupted
        ? `I was interrupted before I finished${work ? ` “${work}”` : ''}. ${turn.outside_action ? 'Something I started outside Nod may not have finished, so check it before you ask me to continue.' : 'Nothing was sent, submitted or deleted since your last message. Reply to continue.'}`
        : `I couldn't finish ${work ? `“${work}”` : 'this'}. ${error}${advice && (work || failure !== 'offline') ? ` ${advice}` : ''}`;
  const message =
    failure === 'model'
      ? `${body}\n\n[Change the model or check its connection in ${appPages['/settings/models']}](/settings/models).`
      : body;
  await transaction(async (client) => {
    if ((await lockThread(client)).id !== turn.thread_id) return;
    const current = await client.query(
      `SELECT u.id FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.thread_id=$3
       AND status='failed' AND error=$7
       AND ((NOT $6::boolean AND (SELECT id FROM messages WHERE owner_id=$2 AND thread_id=$3 AND role='user'
            ORDER BY created_at DESC,id DESC LIMIT 1) IS NOT DISTINCT FROM $5::uuid)
         OR ($6::boolean AND NOT ${laterSupersedingTurnSql}))
       AND NOT EXISTS (SELECT 1 FROM messages WHERE owner_id=$2 AND thread_id=$3 AND stream_id=$4) FOR UPDATE`,
      [
        turnId,
        ownerId,
        turn.thread_id,
        `${failureStream}:${turnId}`,
        turn.latest_user_message_id,
        Boolean(turn.task_id || work),
        error,
      ],
    );
    if (!current.rowCount) return;
    const ref = { threadId: turn.thread_id, turnId, taskMessageId: turn.taskMessageId };
    const streamId = `${failureStream}:${turnId}`;
    if (failure === 'unknown' && !expected)
      await insertBugReportDraft(
        client,
        ref,
        message.trim(),
        `Nod stopped on an unexpected error${type ? ` (${type})` : ''} while working on a request.`,
        streamId,
      );
    else
      await insertAssistantMessage(
        client,
        ref,
        message.trim(),
        [],
        streamId,
        undefined,
        cause
          ? await scheduleRunNotice(client, turnId, {
              outcome: 'failed',
              ...cause,
              ...(acted ? { acted } : {}),
            })
          : undefined,
      );
    if (modelFailure && (await scheduleRuns(client)))
      await client.query(
        `UPDATE schedule_runs r SET model_failed=true FROM turns u
         WHERE u.id=$1 AND u.owner_id=$2 AND r.owner_id=u.owner_id AND r.turn_id=u.session_id`,
        [turnId, ownerId],
      );
  }, pool);
  return true;
}

export function failAtLimit(turnId: string, monthlyUsd?: number) {
  const reason = monthlyUsd === undefined ? spendingLimitReached : spendingLimitText(monthlyUsd);
  return failTurn(turnId, undefined, reason, {
    next: 'Raise or remove it in [Usage](/usage), or tell me here.',
    cause: { reason, link: 'usage' },
  });
}
