import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import type { InboundMessage, MessagingTransport } from '../src/ports/messaging.ts';

test(
  'API messages sent with replyIn chat are answered in the chat app the owner used last',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_reply_in_${suffix}`;
    const bossSchema = `test_reply_in_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const runtimeRoot = await mkdtemp(join(tmpdir(), 'nod-test-runtime-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));
    process.env.NOD_DATA_ROOT = runtimeRoot;
    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { createChannels } = await import('../src/server/channels.ts');
    const { createApp } = await import('../src/server/app.ts');
    const { createSpeech } = await import('../src/server/speech.ts');
    const { accessCookie, accessKey } = await import('../src/server/access.ts');
    const { dataRoot, ownerId, port, configuration } = await import('../src/server/config.ts');
    let channels: Awaited<ReturnType<typeof createChannels>> | undefined;
    t.after(async () => {
      await channels?.close();
      await thread.boss.stop();
      await db.pool.end();
      try {
        await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
      } finally {
        await admin.end();
      }
    });
    await db.initializeDatabase();
    await thread.initializeThreads();

    const inbox: InboundMessage[] = [];
    const sent: Array<Parameters<MessagingTransport['post']>[0]> = [];
    const transport: MessagingTransport = {
      channels: [
        {
          id: 'telegram',
          status: 'configured',
          missing: [],
          accountId: 'fixture-bot',
          allowedSenderIds: ['fixture-owner'],
        },
      ],
      async poll(accept) {
        for (const message of inbox.splice(0)) await accept(message);
      },
      async receive() {
        return { status: 200, body: 'ok' };
      },
      async post(input) {
        sent.push(input);
        return { id: randomUUID() };
      },
      async close() {},
    };
    channels = await createChannels(db.pool, {
      ownerId,
      transport,
      intervalMs: 60_000,
      subscribe: () => () => {},
      submit: async (text, sourceId, client, channel, messageId) =>
        (
          await thread.submitUserMessage(text, [], {
            sourceId,
            client,
            channel,
            clientMessageId: messageId,
          })
        ).turnId,
    });
    const app = await createApp({
      configuration: () => ({ ...configuration(), llmReady: true }),
      submitMessage: thread.submitUserMessage,
      ownerChannel: () => channels?.ownerChannel() ?? Promise.resolve('web'),
      speech: createSpeech({
        id: 'fixture',
        configured: true,
        async transcribe() {
          return 'Synthetic spoken question.';
        },
        async synthesize() {
          throw new Error('Unexpected synthetic speech output.');
        },
      }),
    });
    const headers = {
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
      cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
    };
    const send = (text: string, extra: Record<string, unknown> = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/messages',
        headers,
        payload: { text, clientMessageId: randomUUID(), ...extra },
      });
    const sendAudio = async (extra: Record<string, unknown> = {}) => {
      const boundary = 'synthetic-reply-in-audio';
      const message = {
        clientMessageId: randomUUID(),
        threadId: (await thread.activeThread(db.pool, ownerId)).id,
        ...extra,
      };
      return app.inject({
        method: 'POST',
        url: '/api/messages/audio',
        headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="message"\r\n\r\n${JSON.stringify(message)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.m4a"\r\nContent-Type: audio/mp4\r\n\r\nSynthetic recording\r\n--${boundary}--\r\n`,
        ),
      });
    };
    const channelOf = async (turnId: string) =>
      (await db.pool.query('SELECT channel FROM turns WHERE id=$1', [turnId])).rows[0]
        .channel as string;
    const finish = (turnId: string) =>
      db.pool.query("UPDATE turns SET status='succeeded',finished_at=now() WHERE id=$1", [turnId]);
    const answer = (turnId: string, text: string) =>
      db.pool.query(
        `INSERT INTO messages(id,owner_id,thread_id,turn_id,role,text)
         SELECT $1,owner_id,thread_id,id,'assistant',$3 FROM turns WHERE id=$2`,
        [randomUUID(), turnId, text],
      );

    const early = await send('Synthetic question before any chat.', { replyIn: 'chat' });
    assert.equal(early.statusCode, 409, early.body);
    assert.equal(
      (await db.pool.query("SELECT count(*)::int AS n FROM messages WHERE role='user'")).rows[0].n,
      0,
    );

    const earlyVoice = await sendAudio({ replyIn: 'chat' });
    assert.equal(earlyVoice.statusCode, 409, earlyVoice.body);

    const rejected = await send('Synthetic question.', { replyIn: 'sms' });
    assert.equal(rejected.statusCode, 400, rejected.body);

    inbox.push({
      channelId: 'telegram',
      accountId: 'fixture-bot',
      senderId: 'fixture-owner',
      messageId: randomUUID(),
      threadId: 'owner-chat',
      text: 'Synthetic hello from the chat app.',
      sentAt: new Date(),
    });
    await channels.drain();
    const origin = (
      await db.pool.query("SELECT turn_id,channel FROM channel_inbox WHERE state='submitted'")
    ).rows[0];
    assert.match(origin.channel, /^telegram:/);
    await finish(origin.turn_id);

    const approval = await send('Synthetic yes.', {
      replyIn: 'chat',
      replyToMessageId: randomUUID(),
      approvalAnswer: { approvalId: randomUUID(), approved: true },
    });
    assert.equal(approval.statusCode, 400, approval.body);

    const routed = await send('Synthetic 1+1=?', { replyIn: 'chat' });
    assert.equal(routed.statusCode, 200, routed.body);
    const routedTurn = routed.json().turnId as string;
    assert.equal(await channelOf(routedTurn), origin.channel);
    await finish(routedTurn);
    await answer(routedTurn, 'Synthetic answer: 2.');
    await channels.drain();
    assert.ok(
      sent.some(
        (item) =>
          item.channelId === 'telegram' &&
          item.threadId === 'owner-chat' &&
          item.text === 'Synthetic answer: 2.',
      ),
      JSON.stringify(sent),
    );

    const voice = await sendAudio({ replyIn: 'chat' });
    assert.equal(voice.statusCode, 200, voice.body);
    const voiceTurn = voice.json().turnId as string;
    assert.equal(voice.json().messageText, 'Synthetic spoken question.');
    assert.equal(await channelOf(voiceTurn), origin.channel);
    await finish(voiceTurn);
    await answer(voiceTurn, 'Synthetic spoken answer.');
    await channels.drain();
    assert.ok(
      sent.some(
        (item) => item.threadId === 'owner-chat' && item.text === 'Synthetic spoken answer.',
      ),
    );

    const plain = await send('Synthetic web question.');
    assert.equal(plain.statusCode, 200, plain.body);
    const plainTurn = plain.json().turnId as string;
    assert.equal(await channelOf(plainTurn), 'web');
    await finish(plainTurn);
    await answer(plainTurn, 'Synthetic web answer.');
    await channels.drain();
    assert.ok(!sent.some((item) => item.text === 'Synthetic web answer.'));
  },
);
