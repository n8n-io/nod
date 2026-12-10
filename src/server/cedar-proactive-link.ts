import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { cedarChannel } from '../shared/cedar-channel.ts';
import { chatClearMarkerSql } from './turn-chain.ts';

export type CedarLinkScope = { threadId: string; chatClearedAt: string | null };
type Link = CedarLinkScope & { signal: AbortSignal; expiresAt: number; heartbeat: string };
const leaseMs = 60000;

export class CedarProactiveLinks {
  readonly instance = randomUUID();
  private readonly links = new Map<string, Link>();

  constructor(private readonly now = () => performance.now()) {}

  open(scope: CedarLinkScope, grant: string, signal: AbortSignal) {
    if (signal.aborted) return;
    const id =
      'cedar-link:' +
      createHash('sha256')
        .update(JSON.stringify([this.instance, grant, scope.threadId, scope.chatClearedAt]))
        .digest('hex');
    if (this.ids().length >= 32 && !this.links.has(id)) return;
    const link = { ...scope, signal, expiresAt: this.now() + leaseMs, heartbeat: randomUUID() };
    this.links.set(id, link);
    signal.addEventListener(
      'abort',
      () => {
        if (this.links.get(id) === link) this.links.delete(id);
      },
      { once: true },
    );
    return { id, heartbeat: link.heartbeat };
  }

  connection(heartbeat: string) {
    this.ids();
    return [...this.links.values()].find((link) => link.heartbeat === heartbeat);
  }

  renew(heartbeat: string) {
    const link = this.connection(heartbeat);
    if (!link) return false;
    link.expiresAt = this.now() + leaseMs;
    return true;
  }

  ids() {
    for (const [id, link] of this.links)
      if (link.signal.aborted || link.expiresAt <= this.now()) this.links.delete(id);
    return [...this.links.keys()];
  }

  has(id: string) {
    return this.ids().includes(id);
  }

  async destination(client: PoolClient, ownerId: string, channel: string) {
    const ids = this.ids();
    if (!ids.length) return;
    const { rows } = await client.query<CedarLinkScope>(
      `SELECT id AS "threadId", ${chatClearMarkerSql} AS "chatClearedAt"
       FROM threads WHERE owner_id=$1 AND archived_at IS NULL FOR SHARE`,
      [ownerId],
    );
    const scope = rows[0];
    if (!scope) return;
    const id = ids.find((id) => {
      const link = this.links.get(id);
      return link?.threadId === scope.threadId && link.chatClearedAt === scope.chatClearedAt;
    });
    if (!id || !this.has(id)) return;
    await client.query(
      `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,received_at,
         state,owner_id,channel,conversation_thread_id,new_message)
       VALUES($1,$2,$3,$4,$5::text,'',clock_timestamp(),'proactive_link',$6,$7,$5::text::uuid,$8::jsonb)
       ON CONFLICT(source_id) DO NOTHING`,
      [
        id,
        cedarChannel.id,
        cedarChannel.accountId,
        cedarChannel.senderId,
        scope.threadId,
        ownerId,
        channel,
        JSON.stringify({ chatClearedAt: scope.chatClearedAt }),
      ],
    );
    if (this.has(id)) return { channel, channelSourceId: id };
  }
}

export function currentCedarLinkSql(ids: string) {
  return `(i.state='proactive_link' AND i.source_id=ANY(${ids}::text[])
    AND i.conversation_thread_id=m.thread_id AND EXISTS (SELECT 1 FROM threads scoped
      WHERE scoped.id=m.thread_id AND scoped.owner_id=m.owner_id AND scoped.archived_at IS NULL
        AND ${chatClearMarkerSql.replace('chat_cleared_at', 'scoped.chat_cleared_at')}
          IS NOT DISTINCT FROM i.new_message->>'chatClearedAt'))`;
}

export function registerCedarLink(
  app: FastifyInstance,
  pool: Pool,
  ownerId: string,
  links: CedarProactiveLinks,
  ready: () => boolean,
  lifetime: () => AbortSignal,
) {
  const path = '/api/channels/cedar/v1/proactive-link';
  const current = async (scope: CedarLinkScope) =>
    ready() &&
    Boolean(
      (
        await pool.query(
          `SELECT 1 FROM threads WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL
       AND ${chatClearMarkerSql} IS NOT DISTINCT FROM $3::text`,
          [ownerId, scope.threadId, scope.chatClearedAt],
        )
      ).rowCount,
    );
  app.get(path, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (!request.headers.authorization) return reply.code(401).send();
    return { available: ready() };
  });
  app.post(path, { bodyLimit: 512 }, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (!request.headers.authorization) return reply.code(401).send();
    const pulse = z.strictObject({ heartbeat: z.uuid() }).safeParse(request.body);
    if (pulse.success) {
      const live = links.connection(pulse.data.heartbeat);
      return reply
        .code(
          live && (await current(live)) && ready() && links.renew(pulse.data.heartbeat) ? 204 : 409,
        )
        .send();
    }
    const scope = z
      .strictObject({
        threadId: z.uuid(),
        chatClearedAt: z.string().min(1).max(128).nullable(),
        grant: z.uuid(),
        instance: z.uuid().nullable(),
      })
      .safeParse(request.body);
    if (!scope.success) return reply.code(400).send();
    if (scope.data.instance !== null && scope.data.instance !== links.instance)
      return reply.code(409).send();
    const stream = new AbortController();
    const signal = AbortSignal.any([stream.signal, lifetime()]);
    const close = () => stream.abort();
    reply.raw.once('close', close);
    try {
      if (!(await current(scope.data)) || signal.aborted) return reply.code(409).send();
      const live = links.open(scope.data, scope.data.grant, signal);
      if (!live) return reply.code(503).send();
      reply.hijack();
      reply.raw.writeHead(200, {
        'content-type': 'application/octet-stream',
        'x-cedar-link-instance': links.instance,
        'x-cedar-link-heartbeat': live.heartbeat,
        'x-accel-buffering': 'no',
        'cache-control': 'no-store',
      });
      reply.raw.write(Buffer.from([1]));
      while (!signal.aborted) {
        await delay(15000, undefined, { signal });
        if (
          !links.connection(live.heartbeat) ||
          !(await current(scope.data)) ||
          signal.aborted ||
          !reply.raw.write(Buffer.from([1]))
        )
          break;
      }
    } catch (cause) {
      if (!signal.aborted && !reply.raw.headersSent) throw cause;
    } finally {
      close();
      reply.raw.off('close', close);
      if (reply.raw.headersSent) reply.raw.end();
    }
  });
}
