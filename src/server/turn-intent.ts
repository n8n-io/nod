import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from './db.ts';
import { working } from './events.ts';
import type { ThreadDependencies } from './turn-context.ts';

export async function recordIntent(client: PoolClient, turnId: string, line: string, steers = 0) {
  await client.query(
    `WITH s AS (SELECT COALESCE(max(created_at),'-infinity') AS at,count(*)::int AS n FROM turn_events
       WHERE turn_id=$2 AND type='steered')
     INSERT INTO turn_events(id,turn_id,type,summary) SELECT $1,$2,'intent',$3 FROM s
     WHERE s.n=$4
       AND NOT EXISTS (SELECT 1 FROM turn_events e WHERE e.turn_id=$2
         AND e.type IN ('intent','step','thought','retry','final') AND e.created_at>=s.at)
       AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.turn_id=$2 AND m.role='assistant'
         AND m.created_at>=s.at)`,
    [randomUUID(), turnId, line, steers],
  );
}

export async function showIntent(
  turn: { id: string; owner_id: string; parent_turn_id: string | null },
  text: string,
  steers: number,
  write: NonNullable<ThreadDependencies['activityLine']>,
  signal: AbortSignal,
  current: <T>(operation: (client: PoolClient) => Promise<T>) => Promise<T>,
) {
  let question: string | undefined;
  if (turn.parent_turn_id && !steers) {
    const asked = (
      await pool.query<{ text: string }>(
        `SELECT m.text FROM turns p JOIN messages m ON m.turn_id=p.id AND m.owner_id=p.owner_id
         WHERE p.id=$1 AND p.owner_id=$2 AND p.waiting_reason='question' AND m.role='assistant'
         ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,
        [turn.parent_turn_id, turn.owner_id],
      )
    ).rows[0];
    if (!asked) return;
    question = asked.text;
  }
  const line = await write(
    turn.id,
    { text, ...(question ? { question } : {}) },
    AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  );
  if (!line) return;
  await current((client) => recordIntent(client, turn.id, line, steers));
  working();
}
