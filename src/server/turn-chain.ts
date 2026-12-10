import type { TurnRef } from './thread.ts';
import type { PoolClient } from 'pg';

export const chatClearMarkerSql = `to_char(chat_cleared_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const cedarQuestionReactionPrefix = 'reaction-reply:cedar-question:';

export const browserOf = (turn: TurnRef) => turn.browserId ?? turn.threadId;

export const taskMessageSql =
  '(t.message_id=m.id OR mt.task_id=t.id OR m.reply_to_message_id=t.message_id OR pt.task_id=t.id)';

export const foregroundChatSql = (turn: string) =>
  `(${turn}.session_id=${turn}.thread_id OR EXISTS(
    SELECT 1 FROM turns root WHERE root.id=${turn}.session_id AND root.owner_id=${turn}.owner_id
      AND root.thread_id=${turn}.thread_id AND to_jsonb(root)->>'explicit_new'='true'))`;

export const explicitTaskReplySql = (turn: string) =>
  `(to_jsonb(${turn})->>'explicit_new' IS NOT DISTINCT FROM 'true' AND ${turn}.session_id<>${turn}.id)`;

export async function applyTaskInput(
  client: PoolClient,
  ownerId: string,
  taskId: string,
  turnId: string,
) {
  const {
    rows: [task],
  } = await client.query<{ revision: number; session_id: string }>(
    "UPDATE tasks SET revision=revision+1,state='open',closed_at=NULL,finish_message_id=NULL,turn_id=$3,updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING revision,session_id",
    [taskId, ownerId, turnId],
  );
  if (!task) throw new Error('The task is no longer available for this reply.');
  await client.query('UPDATE turns SET task_id=$1,task_revision=$2 WHERE id=$3 AND owner_id=$4', [
    taskId,
    task.revision,
    turnId,
    ownerId,
  ]);
  return task;
}

export function supersededSql(alias: string, newer: string) {
  return `EXISTS(SELECT 1 FROM turns newer WHERE newer.owner_id=${alias}.owner_id AND newer.session_id=${alias}.session_id
    AND newer.id<>${alias}.id AND ${newer})`;
}

export function activePaymentTurnSql(alias: string) {
  return `${alias}.status IN ('running','waiting')
    AND NOT ${supersededSql(
      alias,
      `newer.source='user' AND newer.created_at>=${alias}.created_at
      AND NOT (${explicitTaskReplySql('newer')} AND newer.started_at IS NULL)`,
    )}`;
}

export function waitingTurnSql(alias: string, reason?: 'credentials' | 'question') {
  return `${alias}.status='waiting'${reason ? ` AND ${alias}.waiting_reason='${reason}'` : ''}
    AND EXISTS(SELECT 1 FROM threads wt WHERE wt.id=${alias}.thread_id AND wt.owner_id=${alias}.owner_id AND wt.archived_at IS NULL)
    AND NOT ${supersededSql(alias, `newer.started_at>=${alias}.started_at`)}`;
}

export async function taskContinuationBlocked(
  client: PoolClient,
  ownerId: string,
  threadId: string,
  sessionId: string,
) {
  const waiting = waitingTurnSql('u');
  const { rowCount } = await client.query(
    `SELECT 1 FROM turns u WHERE u.owner_id=$1 AND u.thread_id=$2 AND u.session_id=$3 AND (
      (${waiting})
      OR EXISTS (SELECT 1 FROM approvals a WHERE a.owner_id=u.owner_id AND a.turn_id=u.id AND (
        (a.status='pending' AND (u.status='running' OR (${waiting})))
        OR a.status='executing'
        OR (a.status='confirmed' AND EXISTS (SELECT 1 FROM turns e WHERE e.id=a.execution_turn_id
          AND e.owner_id=u.owner_id AND e.thread_id=u.thread_id AND e.status IN ('queued','running')))
      ))
      OR (u.status='running' AND EXISTS (SELECT 1 FROM vault_payments p WHERE p.owner_id=u.owner_id AND p.turn_id=u.id AND p.status='pending'))
      OR (u.status='running' AND EXISTS (SELECT 1 FROM card_interactions c WHERE c.owner_id=u.owner_id AND c.turn_id=u.id AND c.status='open'))
    ) LIMIT 1`,
    [ownerId, threadId, sessionId],
  );
  return Boolean(rowCount);
}

export const laterSupersedingTurnSql = `EXISTS(SELECT 1 FROM turns n WHERE n.owner_id=u.owner_id AND n.session_id=u.session_id
  AND (n.created_at,n.id)>(u.created_at,u.id)
  AND NOT (${explicitTaskReplySql('n')} AND n.started_at IS NULL)
  AND NOT (n.status='succeeded' AND n.started_at IS NULL AND n.message_id IS NOT NULL
    AND n.source IN ('user','task')))`;

export const withdrawnSql = (message: string) =>
  `EXISTS(SELECT 1 FROM turns w WHERE w.owner_id=${message}.owner_id AND w.withdrawn
    AND (w.id=${message}.turn_id OR w.message_id=${message}.id))`;

export const reactionReplySql = (message: string) =>
  `EXISTS (SELECT 1 FROM turns reaction_turn
    WHERE reaction_turn.owner_id=${message}.owner_id AND reaction_turn.message_id=${message}.id
      AND starts_with(reaction_turn.source_id,'reaction-reply:'))`;

export function turnChainSql() {
  return `WITH RECURSIVE chain(id,next,thread_id) AS (
    SELECT u.id,u.parent_turn_id,u.thread_id FROM turns u WHERE u.id=$1 AND u.owner_id=$2 AND u.thread_id=$3
    UNION
    SELECT u.id,u.parent_turn_id,u.thread_id FROM chain c
    JOIN turns u ON u.id=c.next AND u.owner_id=$2 AND u.thread_id=c.thread_id
  )`;
}

export function workOriginSql(row: string) {
  return `LEFT JOIN LATERAL (
      WITH RECURSIVE chain(id,next,thread_id,depth) AS (
        (SELECT f.id,f.parent_turn_id,f.thread_id,0 FROM turns f
          WHERE f.owner_id=${row}.owner_id AND f.session_id=${row}.session_id ORDER BY f.created_at,f.id LIMIT 1)
        UNION ALL
        SELECT u.id,u.parent_turn_id,u.thread_id,c.depth+1 FROM chain c
        JOIN turns u ON u.id=c.next AND u.owner_id=${row}.owner_id AND u.thread_id=c.thread_id WHERE c.depth<200
      )
      SELECT r.source,r.source_id FROM chain c JOIN turns r ON r.id=c.id ORDER BY c.depth DESC LIMIT 1
    ) work_origin ON true
    LEFT JOIN tasks work_task ON work_task.owner_id=${row}.owner_id AND work_task.id=${row}.session_id
    LEFT JOIN schedules work_schedule ON work_origin.source='schedule' AND work_schedule.owner_id=${row}.owner_id
      AND work_schedule.id::text=split_part(work_origin.source_id,':',2)`;
}

export function workKindSql(row: string, thread = `${row}.thread_id`) {
  return `CASE WHEN ${row}.session_id=${thread} THEN 'chat'
    WHEN work_task.activity_key IS NOT NULL THEN 'background'
    WHEN work_origin.source='schedule' THEN 'schedule'
    WHEN work_origin.source='event' THEN 'background' ELSE 'chat' END`;
}
