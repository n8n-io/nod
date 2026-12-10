import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rename, rm, truncate } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import Fastify from 'fastify';
import pg from 'pg';
import { createChannelSettings } from '../src/server/channel-settings.ts';
import { createChannelSessionStore } from '../src/server/channel-session.ts';
import { createChatSdkSetupVerifier } from '../src/providers/chat-sdk/settings.ts';
import { createWhatsAppLinkedTransport } from '../src/providers/chat-sdk/whatsapp.ts';
import type { ApplicationAdapters } from '../src/server/composition.ts';
import type { RuntimeContext } from '../src/ports/agent.ts';
import type {
  InboundApproval,
  InboundInteraction,
  InboundNewMessage,
  MessagingTransport,
} from '../src/ports/messaging.ts';
import type { SpeechProvider } from '../src/ports/speech.ts';
import type { ModelDefinition } from '../src/ports/models.ts';
import type { FeedbackEnvelope } from '../src/ports/feedback.ts';
import type { MessagingAttachment } from '../src/ports/messaging.ts';
import { createLedger } from '../src/server/ledger.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';
import { createPostHogAnalytics } from '../src/providers/posthog/analytics.ts';
import { posthogConfig } from '../src/shared/analytics.ts';
import { accessCookie } from '../src/server/access.ts';
import {
  cedarChannel,
  cedarModelPayloadLimit,
  cedarModelSnapshot,
} from '../src/shared/cedar-channel.ts';
import { analyticsRoutes, createAnalytics } from '../src/server/analytics.ts';
import { gunzipSync } from 'node:zlib';
import { createSpeech } from '../src/server/speech.ts';
import { createChannelMedia } from '../src/server/channel-media.ts';
import { createOpenAISpeechProvider } from '../src/providers/openai/speech.ts';
import { createElevenLabsSpeechProvider } from '../src/providers/elevenlabs/speech.ts';
import { registerSpeechSettings } from '../src/server/speech-settings.ts';
import {
  defaultPreferences,
  validatePreferences,
  type createPreferencesStore,
} from '../src/server/preferences.ts';
import { speechVoices } from '../src/shared/speech.ts';
import { runProcess, serviceEnvironment } from '../src/providers/process.ts';
import { recentOwnerWords } from '../src/server/owner-instructions.ts';
import { trustBasis } from '../src/server/trust-basis.ts';

test('channel media honors the pre-transcription guard before opening the speech service', async () => {
  const media = createChannelMedia({
    artifacts: { storeArtifact: async () => assert.fail('No files are stored before intake.') },
    speech: { transcribe: async () => assert.fail('An expired intake cannot use speech.') },
  });
  const guard = new Error('Fixture conversation changed');
  await assert.rejects(
    media.prepare(
      [
        {
          voice: true,
          mimeType: 'audio/wav',
          name: 'voice.wav',
          size: 1,
          read: async () => new Uint8Array([1]),
        },
      ],
      new AbortController().signal,
      async () => {
        throw guard;
      },
    ),
    (error) => error === guard,
  );
});

test('speech settings explicitly refresh account voices and keep other voices usable during a provider outage', async (t) => {
  let version = 1;
  let key = 'fixture-private-elevenlabs-key';
  let calls = 0;
  let unavailable = false;
  const provider = createElevenLabsSpeechProvider({
    apiKey: async () => key,
    configured: () => true,
    fetch: async (input) => {
      assert.equal(new URL(String(input)).pathname, '/v2/voices');
      calls++;
      return unavailable
        ? new Response('fixture-private-elevenlabs-key', { status: 503 })
        : Response.json({
            voices: [{ voice_id: `fixture_voice_${version}`, name: `Voice ${version}` }],
            has_more: false,
          });
    },
  });
  const app = Fastify();
  registerSpeechSettings(app, {
    preferences: { get: async () => ({ ...defaultPreferences }) } as ReturnType<
      typeof createPreferencesStore
    >,
    speech: createSpeech({
      ...provider,
      synthesize: (text, signal, report, options) =>
        options?.voice === 'openai:coral'
          ? Promise.resolve({
              bytes: Buffer.from('synthetic preview'),
              mimeType: 'audio/mpeg',
              fileName: 'preview.mp3',
            })
          : provider.synthesize(text, signal, report, options),
      get voices() {
        return [
          ...speechVoices.filter((voice) => voice.id === 'openai:coral'),
          ...(provider.voices ?? []),
        ];
      },
    }),
  });
  t.after(() => app.close());
  const first = await app.inject('/api/speech');
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal(first.json().voices[1].id, 'elevenlabs-direct:fixture_voice_1');
  assert.doesNotMatch(first.body, /fixture-private-elevenlabs-key/);
  version = 2;
  await app.inject('/api/speech');
  assert.equal(calls, 1);
  const refreshed = await app.inject({
    method: 'POST',
    url: '/api/speech/voices/refresh',
    payload: {},
  });
  assert.equal(refreshed.statusCode, 200);
  assert.equal(calls, 2);
  assert.equal(refreshed.json().voices[1].id, 'elevenlabs-direct:fixture_voice_2');
  assert.equal(
    validatePreferences({ speechVoice: 'elevenlabs-direct:fixture_voice_2' }).speechVoice,
    'elevenlabs-direct:fixture_voice_2',
  );
  unavailable = true;
  const failed = await app.inject({
    method: 'POST',
    url: '/api/speech/voices/refresh',
    payload: {},
  });
  assert.equal(failed.statusCode, 200);
  assert.equal(failed.json().synthesis, true);
  assert.equal(failed.json().voices[0].id, 'openai:coral');
  assert.match(failed.json().voicesError, /ElevenLabs/);
  assert.doesNotMatch(failed.body, /fixture-private-elevenlabs-key/);
  assert.equal(calls, 3);
  key = 'fixture-rotated-elevenlabs-key';
  const healthyPreview = await app.inject({
    method: 'POST',
    url: '/api/speech/preview',
    payload: { voice: 'openai:coral' },
  });
  assert.equal(healthyPreview.statusCode, 200);
  assert.equal(healthyPreview.body, 'synthetic preview');
  assert.equal(calls, 3);
});

test('speech previews reject unavailable voices, serialize generation and release cancelled requests', async (t) => {
  let calls = 0;
  let started!: () => void;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const signals: AbortSignal[] = [];
  const requests: Array<{ text: string; voice: string | undefined }> = [];
  let defaultVoice: string | undefined = 'openai:coral';
  const app = Fastify();
  registerSpeechSettings(app, {
    preferences: { get: async () => ({ locale: 'pt-PT' }) } as ReturnType<
      typeof createPreferencesStore
    >,
    speech: createSpeech({
      id: 'fixture',
      configured: true,
      get defaultVoice() {
        return defaultVoice;
      },
      voices: [
        { id: 'openai:coral', name: 'Coral', description: 'Synthetic voice', engine: 'OpenAI' },
        {
          id: 'local:pf_dora',
          name: 'Dora',
          description: 'Synthetic voice',
          engine: 'Local',
          language: 'pt-BR',
        },
      ],
      synthesize: async (text, signal, _report, options) => {
        calls++;
        signals.push(signal!);
        requests.push({ text, voice: options?.voice });
        if (calls === 1) {
          started();
          await held;
        }
        return {
          bytes: Buffer.from('synthetic-audio'),
          mimeType: 'audio/wav',
          fileName: 'preview.wav',
        };
      },
    }),
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    finish();
    await app.close();
  });
  const send = (voice: string | null, signal?: AbortSignal, extra: Record<string, unknown> = {}) =>
    fetch(origin + '/api/speech/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voice, ...extra }),
      signal,
    });
  assert.equal((await send('elevenlabs:sarah')).status, 400);
  assert.equal(calls, 0);
  const controller = new AbortController();
  const first = send('openai:coral', controller.signal).catch(() => undefined);
  await ready;
  assert.equal((await send('openai:coral')).status, 409);
  controller.abort();
  await first;
  for (let attempt = 0; attempt < 100 && !signals[0].aborted; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(signals[0].aborted, true);
  const next = await send('openai:coral');
  assert.equal(next.status, 200);
  assert.equal(next.headers.get('cache-control'), 'no-store');
  assert.equal(next.headers.get('content-type'), 'audio/wav');
  assert.equal(await next.text(), 'synthetic-audio');
  assert.deepEqual(
    requests.map((request) => request.voice),
    ['openai:coral', 'openai:coral'],
  );
  await t.test('custom preview text is rejected before generation', async () => {
    const before = calls;
    for (const text of ['Olá! Posso ajudar com o teu próximo projeto.', '', '   ', 42, null]) {
      assert.equal((await send('openai:coral', undefined, { text })).ok, false);
      assert.equal(calls, before);
    }
  });
  await t.test('preview samples follow voice language before browser locale', async () => {
    const english = requests[0].text;
    for (const [locale, script] of [
      ['ar-SA', /\p{Script=Arabic}/u],
      ['ko-KR', /\p{Script=Hangul}/u],
      ['ru-RU', /\p{Script=Cyrillic}/u],
      ['ja-JP', /\p{Script=Hiragana}/u],
      ['hi-IN', /\p{Script=Devanagari}/u],
    ] as const) {
      const response = await send('openai:coral', undefined, { locale });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(requests.at(-1)?.voice, 'openai:coral');
      assert.match(requests.at(-1)!.text, script);
    }
    assert.equal((await send('openai:coral', undefined, { locale: 'pt-PT' })).status, 200);
    const portuguese = requests.at(-1)!.text;
    assert.notEqual(portuguese, english);
    assert.equal((await send('local:pf_dora', undefined, { locale: 'ar-SA' })).status, 200);
    assert.deepEqual(requests.at(-1), { text: portuguese, voice: 'local:pf_dora' });
    for (const locale of ['en-GB', 'zz-ZZ']) {
      assert.equal((await send('openai:coral', undefined, { locale })).status, 200);
      assert.equal(requests.at(-1)?.text, english);
    }
  });
  await t.test('default previews pass the resolved default voice explicitly', async () => {
    assert.equal((await send(null)).status, 200);
    assert.equal(requests.at(-1)?.voice, 'openai:coral');
  });
  await t.test('unavailable default voices never reach synthesis', async () => {
    const before = calls;
    for (const missing of [undefined, 'openai:missing']) {
      defaultVoice = missing;
      assert.equal((await send(null)).status, 400);
      assert.equal(calls, before);
    }
  });
  await t.test(
    'local preparation preserves automatic and explicit voice choices independently of browser language',
    async () => {
      const localApp = Fastify();
      let ready = false;
      let saved = { ...defaultPreferences };
      registerSpeechSettings(localApp, {
        speech: createSpeech({
          id: 'local-fixture',
          configured: true,
          voices: speechVoices.filter((voice) => voice.engine === 'Local'),
          synthesize: async () => assert.fail('Preparing voices must not generate audio.'),
        }),
        preferences: {
          validate: validatePreferences,
          get: async () => saved,
          update: async (change) => {
            assert.equal(ready, true);
            saved = { ...saved, ...validatePreferences(change) };
            return saved;
          },
        },
        local: {
          prepare: async () => {
            ready = true;
          },
          prepareTranscription: async () => {
            ready = true;
          },
          status: () => ({ state: ready ? 'ready' : 'not_downloaded' }),
          transcriptionStatus: () => ({ state: ready ? 'ready' : 'not_downloaded' }),
          close: async () => {},
        },
      });
      try {
        for (const locale of ['en-GB', 'EN-gb', 'en-AU', 'pt-PT', 'zz-ZZ']) {
          ready = false;
          saved.speechVoice = null;
          const response = await localApp.inject({
            method: 'POST',
            url: '/api/speech/prepare',
            payload: { locale },
          });
          assert.equal(response.statusCode, 200);
          assert.equal(saved.speechVoice, null, locale);
        }
        saved.speechVoice = 'local:bm_george';
        assert.equal(
          (
            await localApp.inject({
              method: 'POST',
              url: '/api/speech/prepare',
              payload: { locale: 'fr-FR' },
            })
          ).statusCode,
          200,
        );
        assert.equal(saved.speechVoice, 'local:bm_george');
      } finally {
        await localApp.close();
      }
    },
  );
});

test('input preparation reuses cloud transcription and preserves an explicit local speech choice', async (t) => {
  const app = Fastify();
  let voice: string | null = null;
  let inputReady = false;
  let inputPreparations = 0;
  let fullPreparations = 0;
  registerSpeechSettings(app, {
    speech: createSpeech({
      id: 'synthetic-cloud',
      configured: true,
      transcriptionConfigured: true,
      synthesize: async () => assert.fail('Input preparation must not synthesize audio.'),
      transcribe: async () => assert.fail('Preparation must not receive a recording.'),
    }),
    preferences: { get: async () => ({ ...defaultPreferences, speechVoice: voice }) } as ReturnType<
      typeof createPreferencesStore
    >,
    local: {
      prepare: async () => {
        fullPreparations++;
      },
      prepareTranscription: async () => {
        inputPreparations++;
        inputReady = true;
      },
      status: () => ({ state: 'not_downloaded' }),
      transcriptionStatus: () => ({ state: inputReady ? 'ready' : 'not_downloaded' }),
      close: async () => {},
    },
    inputFormat: (selected) => (selected?.startsWith('local:') ? 'wav' : undefined),
  });
  t.after(() => app.close());
  const prepare = () =>
    app.inject({ method: 'POST', url: '/api/speech/prepare', payload: { inputOnly: true } });
  assert.equal((await prepare()).json().transcription, true);
  assert.equal(inputPreparations, 0);
  voice = 'local:af_heart';
  assert.equal((await app.inject('/api/speech')).json().transcription, false);
  const local = await prepare();
  assert.equal(local.statusCode, 200);
  assert.equal(local.json().transcriptionFormat, 'wav');
  assert.equal(local.json().local.state, 'not_downloaded');
  assert.equal(local.json().localInput.state, 'ready');
  assert.equal(inputPreparations, 1);
  assert.equal(fullPreparations, 0);
  assert.equal(voice, 'local:af_heart');
  assert.equal((await app.inject('/api/speech')).json().transcription, true);
});

test('OpenAI previews keep Opus while opted-in synthesis returns MP3', async (t) => {
  const requests: unknown[] = [];
  let keyRequests = 0;
  const endpoint = Fastify();
  endpoint.post('/v1/audio/speech', async (request, reply) => {
    assert.equal(request.headers.authorization, 'Bearer synthetic-speech-key');
    requests.push(request.body);
    const format = (request.body as { response_format: string }).response_format;
    return reply
      .type(format === 'mp3' ? 'audio/mpeg' : 'audio/ogg')
      .send(Buffer.from('synthetic-' + format));
  });
  const origin = await endpoint.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => endpoint.close());
  for (const [model, configuredVoice, expectedVoice] of [
    ['gpt-4o-mini-tts', 'alloy', 'alloy'],
    ['tts-1', 'alloy', 'alloy'],
    ['tts-1-hd', 'alloy', 'alloy'],
    ['gpt-4o-mini-tts', '', 'coral'],
  ] as const) {
    await t.test(`${model} (${configuredVoice || 'empty default'})`, async () => {
      const provider = createOpenAISpeechProvider({
        connection: async () => {
          keyRequests++;
          return { key: 'synthetic-speech-key' };
        },
        speechModel: model,
        voice: configuredVoice,
        fetch: async (input, init) => {
          assert.equal(String(input), 'https://api.openai.com/v1/audio/speech');
          return fetch(origin + '/v1/audio/speech', init);
        },
      });
      const app = Fastify();
      registerSpeechSettings(app, {
        speech: createSpeech(provider),
        preferences: {
          get: async () => ({ speechVoice: null, speechReply: 'voice' }),
        } as ReturnType<typeof createPreferencesStore>,
      });
      try {
        const preview = (voice: string | null) =>
          app.inject({
            method: 'POST',
            url: '/api/speech/preview',
            payload: { voice, locale: 'ja-JP' },
          });
        const response = await preview(null);
        assert.equal(response.statusCode, 200, response.body);
        assert.equal(response.body, 'synthetic-opus');
        const text = (requests.at(-1) as { input: string }).input;
        assert.match(text, /\p{Script=Hiragana}/u);
        assert.deepEqual(requests.at(-1), {
          model,
          input: text,
          voice: expectedVoice,
          response_format: 'opus',
        });
        const before = requests.length;
        const keysBefore = keyRequests;
        if (model === 'gpt-4o-mini-tts') {
          assert.equal((await preview('openai:marin')).statusCode, 200);
          assert.deepEqual(requests.at(-1), {
            model,
            input: text,
            voice: 'marin',
            response_format: 'opus',
          });
        } else {
          assert.equal((await preview('openai:marin')).statusCode, 400);
          await assert.rejects(
            provider.synthesize(text, undefined, undefined, { voice: 'openai:marin' }),
            /unavailable/,
          );
          assert.equal(requests.length, before);
          assert.equal(keyRequests, keysBefore);
        }
        const mp3 = await createSpeech(provider).synthesize(text, undefined, {
          preferredFormat: 'mp3',
        });
        assert.deepEqual(requests.at(-1), {
          model,
          input: text,
          voice: expectedVoice,
          response_format: 'mp3',
        });
        assert.equal(mp3.mimeType, 'audio/mpeg');
        assert.equal(mp3.fileName, 'reply.mp3');
        assert.equal(mp3.bytes.toString(), 'synthetic-mp3');
      } finally {
        await app.close();
      }
    });
  }
});

test('analytics drops revoked owner queues while preserving another owner and rechecks dispatch consent', async (t) => {
  const received: { distinct_id: string; event: string; properties: Record<string, unknown> }[] =
    [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const raw =
      typeof options.body === 'string'
        ? options.body
        : gunzipSync(options.body as Uint8Array).toString();
    received.push(...JSON.parse(raw).batch);
    return Response.json({ status: 1 });
  });
  const installationId = randomUUID();
  const local = `local:${installationId}`;
  const analytics = await createAnalytics({
    provider: createPostHogAnalytics(),
    environment: 'production',
    dataRoot: '.',
    installationId,
  });
  t.after(() => analytics.shutdown());
  for (const owner of ['alex', 'sam', 'never']) {
    if (owner !== 'never') analytics.setUsageData(owner, true);
    analytics.capture(owner, {
      event: owner === 'sam' ? 'chat_stopped' : 'conversation_reset',
    });
  }
  analytics.setUsageData('alex', false);
  await analytics.shutdown();
  assert.deepEqual(
    received.map((event) => [event.distinct_id, event.event]),
    [[local, 'chat_stopped']],
  );
  assert.equal(received[0]?.properties.$process_person_profile, false);

  received.length = 0;
  const ownerBound = createPostHogAnalytics();
  const signal = new AbortController().signal;
  ownerBound.capture({ distinctId: local, event: 'chat_stopped', properties: {} }, signal);
  ownerBound.capture(
    { distinctId: `local:${randomUUID()}`, event: 'chat_stopped', properties: {} },
    signal,
  );
  await ownerBound.shutdown();
  assert.deepEqual(
    received.map((event) => event.distinct_id),
    [local],
  );
});

test('person properties use an awaited PostHog update independent of event capture', async (t) => {
  const requests: { url: string; options: RequestInit }[] = [];
  let status = 200;
  let responseBody = '{"status":"Ok"}';
  let waitForAbort = false;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests.push({ url: String(url), options });
    if (waitForAbort)
      return new Promise<Response>((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
          once: true,
        });
      });
    return new Response(responseBody, { status });
  });
  const analytics = createPostHogAnalytics();
  t.after(() => analytics.shutdown());
  assert.ok(analytics.setPersonProperties);
  const profile = {
    distinctId: 'local:synthetic-installation',
    properties: { email: 'owner@example.test', onboarding_focus: 'mostly_work' },
  };
  assert.equal(await analytics.setPersonProperties(profile, new AbortController().signal), true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, `${posthogConfig.host}/i/v0/e/`);
  assert.equal(requests[0]?.options.method, 'POST');
  assert.equal(new Headers(requests[0]?.options.headers).get('content-type'), 'application/json');
  assert.equal(requests[0]?.options.redirect, 'error');
  assert.deepEqual(JSON.parse(String(requests[0]?.options.body)), {
    api_key: posthogConfig.key,
    event: '$set',
    distinct_id: profile.distinctId,
    properties: { $set: profile.properties, $geoip_disable: true },
  });

  status = 503;
  assert.equal(await analytics.setPersonProperties(profile, new AbortController().signal), false);
  assert.equal(requests.length, 2);

  status = 200;
  responseBody = '{"status":"Ok","quota_limited":["events"]}';
  assert.equal(await analytics.setPersonProperties(profile, new AbortController().signal), false);
  responseBody = '{"status":"Failed"}';
  assert.equal(await analytics.setPersonProperties(profile, new AbortController().signal), false);
  responseBody = '{"status":';
  assert.equal(await analytics.setPersonProperties(profile, new AbortController().signal), false);
  assert.equal(requests.length, 5);

  const aborted = new AbortController();
  aborted.abort();
  assert.equal(await analytics.setPersonProperties(profile, aborted.signal), false);
  assert.equal(requests.length, 5);

  waitForAbort = true;
  const inFlight = new AbortController();
  const update = analytics.setPersonProperties(profile, inFlight.signal);
  inFlight.abort();
  assert.equal(await update, false);
  assert.equal(requests.length, 6);
});

test(
  'queued channel schedule requests wait until channel initialization finishes',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = 'test_channel_startup_' + suffix;
    const bossSchema = 'test_channel_startup_boss_' + suffix;
    const data = await mkdtemp(join(tmpdir(), 'nod-channel-startup-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    t.after(async () => {
      await admin.query(
        `DROP SCHEMA IF EXISTS ${bossSchema} CASCADE; DROP SCHEMA IF EXISTS ${schema} CASCADE`,
      );
      await admin.end();
      await rm(data, { recursive: true, force: true });
    });
    await admin.query('CREATE SCHEMA ' + schema);
    const result = await runProcess(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      timeoutMs: 25_000,
      env: {
        ...serviceEnvironment(),
        DOTENV_CONFIG_PATH: '/dev/null',
        TEST_DATABASE_URL: process.env.TEST_DATABASE_URL,
        NOD_TEST_STARTUP_SCHEMA: schema,
        NOD_TEST_STARTUP_BOSS: bossSchema,
        NOD_TEST_STARTUP_ROOT: data,
      },
      input: String.raw`
        import assert from 'node:assert/strict';
        import { randomUUID } from 'node:crypto';
        import { setTimeout as delay } from 'node:timers/promises';
        const repo = process.cwd();
        const schema = process.env.NOD_TEST_STARTUP_SCHEMA;
        const bossSchema = process.env.NOD_TEST_STARTUP_BOSS;
        const url = new URL(process.env.TEST_DATABASE_URL);
        url.searchParams.set('options', '-c search_path=' + schema);
        process.env.DATABASE_URL = url.href;
        process.env.PGBOSS_SCHEMA = bossSchema;
        const data = process.env.NOD_TEST_STARTUP_ROOT;
        process.env.NOD_DATA_ROOT = data;
        globalThis.fetch = async () => { throw new Error('This check must not call an outside service.'); };
        const { createApplication } = await import(repo + '/src/server/composition.ts');
        const { pool, initializeDatabase } = await import(repo + '/src/server/db.ts');
        const { ownerId } = await import(repo + '/src/server/config.ts');
        const thread = await import(repo + '/src/server/thread.ts');
        const { fakeComputer, fakeWorkspace } = await import(repo + '/tests/runtime-fixtures.ts');
        const { createIntegrationFixture } = await import(repo + '/scripts/e2e-fixtures.ts');
        const { createChatSdkTransport } = await import(repo + '/src/providers/chat-sdk/index.ts');
        const { createChatSdkSetupVerifier } = await import(repo + '/src/providers/chat-sdk/settings.ts');
        await initializeDatabase();
        await thread.initializeThreads();
        const submitted = await thread.submitUserMessage('Create the synthetic queued channel schedule.', [], { channel: 'telegram:synthetic-startup', clientMessageId: randomUUID() });
        const prompt = 'Review inbox@example.test. Never send email.';
        let calls = 0;
        let release;
        let entered;
        const held = new Promise(resolve => { release = resolve; });
        const initializing = new Promise(resolve => { entered = resolve; });
        const query = pool.query.bind(pool);
        pool.query = async (...args) => {
          if (typeof args[0] === 'string' && args[0].startsWith('CREATE TABLE IF NOT EXISTS channel_settings(')) {
            await query('INSERT INTO account_settings(owner_id,onboarding_completed,usage_data,traces) VALUES($1,true,false,false) ON CONFLICT(owner_id) DO UPDATE SET onboarding_completed=true', [ownerId]);
            entered();
            await held;
          }
          return query(...args);
        };
        const curator = {
          id: 'fixture', configured: true,
          curate: async ({ input }) => input.purpose === 'confirmation'
            ? { text: 'Create this schedule?', action: 'Create schedule' }
            : input.purpose === 'confirmation_review' ? { valid: true } : { run: false },
        };
        const transport = createChatSdkTransport(pool, { TELEGRAM_ENABLED: 'true', TELEGRAM_BOT_TOKEN: '987:fixture-not-live', TELEGRAM_ALLOWED_USER_ID: '123456', TELEGRAM_WEBHOOK_SECRET_TOKEN: 'fixture-webhook-secret-32-characters' });
        let application;
        const opening = createApplication({
          agent: { open: async (options) => ({ resumed: false, abort() {}, dispose() {}, prompt: async () => {
            calls++;
            const tool = options.tools.find(tool => tool.name === 'nod');
            assert.ok(tool);
            await tool.execute({ action: 'schedule_create', args: { title: 'Synthetic startup review', prompt, kind: 'recurring', cron: '0 15 * * *', timeZone: 'UTC' } });
            options.onEvent({ type: 'final', text: '' });
          } }), dispose() {} },
          computer: fakeComputer(), workspace: fakeWorkspace(),
          integrations: createIntegrationFixture('http://localhost:4320').provider,
          memoryCurator: { id: 'fixture', configured: false, curate: async () => undefined },
          onboardingCurator: curator, trustCurator: curator, trustModel: 'llm',
          speech: { id: 'fixture', configured: false, synthesize: async () => { throw new Error('Synthetic speech is unused.'); } },
          keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
          model: { provider: 'fixture', name: 'fixture', configured: true },
          messagingSetup: { verifier: createChatSdkSetupVerifier(), create: () => transport },
        }, { heartbeat: false });
        try {
          await initializing;
          await delay(1200);
          assert.equal(calls, 0, 'A queued owner turn ran before channels were ready.');
          assert.equal((await query('SELECT status FROM turns WHERE id=$1', [submitted.turnId])).rows[0].status, 'queued');
          release();
          application = await opening;
          let card;
          for (let attempt = 0; attempt < 250; attempt++) {
            card = (await query('SELECT a.status,m.text FROM approvals a JOIN messages m ON m.id=a.confirmation_message_id WHERE a.turn_id=$1', [submitted.turnId])).rows[0];
            if (card) break;
            const turn = (await query('SELECT status,error FROM turns WHERE id=$1', [submitted.turnId])).rows[0];
            assert.notEqual(turn.status, 'failed', turn.error);
            await delay(20);
          }
          assert.ok(card, 'The queued request did not produce its complete approval after startup.');
          assert.equal(card.status, 'pending');
          assert.ok(card.text.includes('Synthetic startup review'));
          assert.equal(calls, 1);
          assert.equal((await query('SELECT count(*)::int AS count FROM schedules')).rows[0].count, 0);
        } finally {
          release();
          application ??= await opening;
          await application.app.close();
          await pool.end();
        }
      `,
    });
    assert.equal(result.exitCode, 0, result.stdout + result.stderr);
  },
);

test(
  'saved voice changes reach the next explicit and automatic audio delivery',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async () => {
    const result = await runProcess(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      timeoutMs: 25_000,
      env: { ...serviceEnvironment(), TEST_DATABASE_URL: process.env.TEST_DATABASE_URL },
      input: String.raw`
        import assert from 'node:assert/strict';
        import { randomUUID } from 'node:crypto';
        import { mkdtemp, rm } from 'node:fs/promises';
        import { tmpdir } from 'node:os';
        import { join } from 'node:path';
        import { setTimeout as delay } from 'node:timers/promises';
        import pg from 'pg';
        const repo = process.cwd();
        const db = process.env.TEST_DATABASE_URL;
        const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
        const schema = 'test_voice_selection_' + suffix;
        const bossSchema = 'test_voice_selection_boss_' + suffix;
        const admin = new pg.Pool({ connectionString: db });
        await admin.query('CREATE SCHEMA ' + schema);
        const url = new URL(db);
        url.searchParams.set('options', '-c search_path=' + schema);
        process.env.DATABASE_URL = url.href;
        process.env.PGBOSS_SCHEMA = bossSchema;
        const data = await mkdtemp(join(tmpdir(), 'nod-voice-selection-'));
        process.env.NOD_DATA_ROOT = data;
        const authToken = 'synthetic_token_for_disabled_cedar_channel_only';
        process.env.NOD_AUTH_TOKEN = authToken;
        const { createApplication } = await import(repo + '/src/server/composition.ts');
        const { pool } = await import(repo + '/src/server/db.ts');
        const { transaction } = await import(repo + '/src/server/transaction.ts');
        const { submitNewChannelMessage } = await import(repo + '/src/server/thread.ts');
        const { cedarRelayConversation } = await import(repo + '/src/server/channels.ts');
        const { port } = await import(repo + '/src/server/config.ts');
        const { accessCookie } = await import(repo + '/src/server/access.ts');
        const { fakeComputer, fakeWorkspace } = await import(repo + '/tests/runtime-fixtures.ts');
        const { createIntegrationFixture } = await import(repo + '/scripts/e2e-fixtures.ts');
        const { createElevenLabsSpeechProvider } = await import(repo + '/src/providers/elevenlabs/speech.ts');
        const calls = [];
        let release;
        let entered;
        let gate;
        const provider = createElevenLabsSpeechProvider({
          apiKey: async () => 'synthetic-only-key',
          configured: () => true,
          fetch: async (input, options) => {
            const url = new URL(String(input));
            assert.equal(url.origin, 'https://api.elevenlabs.io');
            if (url.pathname === '/v2/voices') return Response.json({ voices: [{ voice_id: 'fixture_alpha', name: 'Alpha' }, { voice_id: 'fixture_beta', name: 'Beta' }], has_more: false });
            assert.match(url.pathname, /^\/v1\/text-to-speech\/fixture_(alpha|beta)$/);
            calls.push({ voice: url.pathname.split('/').at(-1), text: JSON.parse(options.body).text });
            return new Response(Buffer.from('synthetic-generated-audio'), { headers: { 'Content-Type': 'audio/mpeg' } });
          },
        });
        const speechFormats = [];
        const synthesize = provider.synthesize.bind(provider);
        provider.synthesize = (text, signal, report, options) => {
          speechFormats.push({ text, format: options?.preferredFormat });
          return synthesize(text, signal, report, options);
        };
        let application;
        try {
          application = await createApplication({
            agent: { open: async (options) => ({ resumed: false, abort() {}, dispose() {}, prompt: async (text) => {
              const line = text.split('Request data (JSON):\n')[1]?.split('\n')[0];
              if (!line) { options.onEvent({ type: 'final', text: 'NO_REPLY' }); return; }
              const request = JSON.parse(line).currentInstruction;
              if (request === 'held') { entered(); await gate; }
              const name = request === 'automatic' ? 'send_message' : 'create_audio';
              const tool = options.tools.find(tool => tool.name === name);
              assert.ok(tool);
              await tool.execute({ text: 'Synthetic ' + request, ...(request === 'stale-extra' ? { voice: 'elevenlabs-direct:fixture_alpha' } : {}) });
              options.onEvent({ type: 'final', text: '' });
            } }), dispose() {} },
            computer: fakeComputer(), workspace: fakeWorkspace(),
            integrations: createIntegrationFixture('http://localhost:4320').provider,
            memoryCurator: { id: 'fixture', configured: true, curate: async () => ({}) },
            speech: provider,
            keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
            model: { provider: 'fixture', name: 'fixture', configured: true },
            messagingSetup: { cedarRelay: true, create() { throw new Error('Channels are disabled.'); } },
          }, { channels: false, heartbeat: false });
          const headers = { host: 'localhost:' + port, origin: 'http://localhost:' + port, cookie: accessCookie(port) + '=' + authToken };
          const state = await application.app.inject({ url: '/api/state', headers });
          assert.equal(state.statusCode, 200, state.body);
          assert.equal(state.json().cedarProgress, undefined);
          const save = async (speechVoice, speechReply = 'auto') => {
            const response = await application.app.inject({ method: 'PATCH', url: '/api/preferences', headers, payload: { speechVoice, speechReply } });
            assert.equal(response.statusCode, 200, response.body);
            assert.equal(response.json().speechVoice, speechVoice);
          };
          const send = async (text) => {
            const response = await application.app.inject({ method: 'POST', url: '/api/messages', headers, payload: { clientMessageId: randomUUID(), text } });
            assert.equal(response.statusCode, 200, response.body);
            const id = response.json().turnId;
            return id;
          };
          const settle = async (id) => {
            for (let index = 0; index < 400; index++) {
              const row = (await pool.query('SELECT status,error FROM turns WHERE id=$1', [id])).rows[0];
              assert.notEqual(row.status, 'failed', row.error);
              if (row.status === 'succeeded') {
                const messages = (await pool.query("SELECT attachments FROM messages WHERE turn_id=$1 AND role='assistant'", [id])).rows;
                assert.ok(messages.some(row => row.attachments.some(file => file.mimeType === 'audio/mpeg')));
                return;
              }
              await delay(20);
            }
            assert.fail('Synthetic turn did not finish.');
          };
          for (const [text, voice] of [['first', 'fixture_alpha'], ['next', 'fixture_beta'], ['stale-extra', 'fixture_beta']]) {
            await save('elevenlabs-direct:' + voice);
            const id = await send(text);
            await settle(id);
            assert.equal(calls.at(-1).voice, voice);
          }
          await save('elevenlabs-direct:fixture_alpha');
          const held = new Promise(resolve => { entered = resolve; });
          gate = new Promise(resolve => { release = resolve; });
          const pending = await send('held');
          await held;
          await save('elevenlabs-direct:fixture_beta');
          release();
          await settle(pending);
          assert.equal(calls.at(-1).voice, 'fixture_beta');
          await save('elevenlabs-direct:fixture_alpha', 'always');
          await settle(await send('automatic'));
          assert.equal(calls.at(-1).voice, 'fixture_alpha');
          assert.ok(speechFormats.every(({ format }) => format === undefined));
          for (const text of ['cedar explicit', 'automatic']) {
            const messageId = randomUUID();
            const id = await transaction((client) => submitNewChannelMessage(client, {
              threadId: state.json().threadId,
              chatClearedAt: state.json().chatClearedAt ?? null,
              text,
              channel: cedarRelayConversation,
              messageId,
              sourceId: 'cedar:' + messageId,
              signal: new AbortController().signal,
            }), pool);
            assert.ok(id);
            await settle(id);
            assert.deepEqual(speechFormats.at(-1), { text: 'Synthetic ' + text, format: 'mp3' });
            assert.equal(calls.at(-1).voice, 'fixture_alpha');
          }
        } finally {
          release?.();
          await application?.app.close();
          await pool.end();
          await admin.query('DROP SCHEMA IF EXISTS ' + bossSchema + ' CASCADE; DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
          await admin.end();
          await rm(data, { recursive: true, force: true });
        }
      `,
    });
    assert.equal(result.exitCode, 0, result.stderr || result.stdout);
  },
);

test(
  'application loads encrypted channel setup, replaces transports, and continues replies within their channel',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 45000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_channel_app_${suffix}`;
    const bossSchema = `test_channel_app_boss_${suffix}`;
    const objects = await mkdtemp(join(tmpdir(), 'channel-memory-'));
    t.after(() => rm(objects, { recursive: true, force: true }));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.NOD_DATA_ROOT = join(objects, 'runtime');
    const authToken = randomBytes(32).toString('base64url');
    const previousAuthToken = process.env.NOD_AUTH_TOKEN;
    process.env.NOD_AUTH_TOKEN = authToken;
    t.after(() => {
      if (previousAuthToken === undefined) delete process.env.NOD_AUTH_TOKEN;
      else process.env.NOD_AUTH_TOKEN = previousAuthToken;
    });
    const { pool, initializeDatabase } = await import('../src/server/db.ts');
    await initializeDatabase();
    const { createApplication, createDefaultAdapters } =
      await import('../src/server/composition.ts');
    const { dataRoot, port, ownerId } = await import('../src/server/config.ts');
    const key = randomBytes(32);
    const keyStore = { id: 'fixture', configured: true, getKey: async () => key };
    const defaults = createDefaultAdapters({
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_MODE: 'bot',
      WHATSAPP_POLICY_CONFIRMED: 'true',
      WHATSAPP_ALLOWED_NUMBER: '34600000000',
    });
    const audio = {
      bytes: Buffer.from('Synthetic speech'),
      mimeType: 'audio/ogg',
      name: 'voice.ogg',
    };
    const { createSpeech } = await import('../src/server/speech.ts');
    let speechFails = false;
    const rejectedKeys = new Set<string>();
    const { createPiModelBackend } = await import('../src/providers/pi/models.ts');
    const openAIModels = await createPiModelBackend().catalog('openai', 'api_key');
    const requests: Array<{ url: string; key: string | null; model: string | null }> = [];
    const checks: Array<{ model: string; reasoning?: { effort?: string } }> = [];
    const speechRequest = t.mock.method(
      globalThis,
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        const key = new Headers(init?.headers).get('authorization');
        if (url.pathname.endsWith('/responses')) {
          assert.equal(url.origin, 'https://api.openai.com');
          assert.equal(key, 'Bearer fixture-openai');
          assert.ok(init && typeof init.body === 'string');
          checks.push(JSON.parse(init.body as string));
          return Response.json(
            { error: { message: 'Synthetic check unavailable.' } },
            { status: 400 },
          );
        }
        if (url.pathname.endsWith('/models') || url.pathname.endsWith('/key')) {
          if (key && rejectedKeys.has(key)) return new Response(null, { status: 401 });
          if (url.pathname.endsWith('/key')) return Response.json({ data: {} });
          return Response.json({
            data:
              url.hostname === 'api.openai.com'
                ? openAIModels.map((model) => ({ id: model.choice.id }))
                : [
                    {
                      id: 'openai/fixture-model',
                      name: 'Synthetic model',
                      context_length: 32000,
                      supported_parameters: ['tools'],
                      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                      pricing: { prompt: '0', completion: '0' },
                    },
                  ],
          });
        }
        assert.ok(init?.body instanceof FormData || typeof init?.body === 'string');
        assert.equal(init.redirect, 'error');
        requests.push({
          url: String(input),
          key,
          model:
            init.body instanceof FormData
              ? (init.body.get('model') as string)
              : JSON.parse(init.body).model,
        });
        if (speechFails) throw new Error('Synthetic provider failure.');
        return url.pathname.endsWith('/speech')
          ? new Response(Buffer.from('Synthetic spoken reply'), {
              headers: { 'Content-Type': 'audio/mpeg' },
            })
          : Response.json({ text: 'Synthetic transcription' });
      },
    );
    try {
      for (const [environment, provider, model] of [
        [{ OPENROUTER_API_KEY: 'fixture-router' }, 'openrouter', 'openai/gpt-transcribe'],
        [
          { OPENROUTER_API_KEY: 'fixture-router', STT_MODEL: 'gpt-transcribe' },
          'openrouter',
          'openai/gpt-transcribe',
        ],
        [
          { OPENROUTER_API_KEY: 'fixture-router', STT_MODEL: 'qwen/qwen3-asr-1.7b' },
          'openrouter',
          'qwen/qwen3-asr-1.7b',
        ],
        [{ OPENAI_API_KEY: 'fixture-openai' }, 'openai', 'gpt-transcribe'],
        [
          { OPENAI_API_KEY: 'fixture-openai', OPENROUTER_API_KEY: 'fixture-router' },
          'openai',
          'gpt-transcribe',
        ],
      ] as const) {
        const adapters = createDefaultAdapters({
          ...environment,
          NOD_VAULT_KEY: key.toString('base64'),
        });
        await adapters.models!.initialize();
        const speech = createSpeech(adapters.speech);
        speechFails = false;
        assert.equal(await speech.transcribe(audio), 'Synthetic transcription');
        assert.deepEqual(requests.at(-1), {
          url:
            provider === 'openai'
              ? 'https://api.openai.com/v1/audio/transcriptions'
              : 'https://openrouter.ai/api/v1/audio/transcriptions',
          key: provider === 'openai' ? 'Bearer fixture-openai' : 'Bearer fixture-router',
          model,
        });
        const beforeFailure = requests.length;
        speechFails = true;
        await assert.rejects(speech.transcribe(audio));
        assert.equal(requests.length, beforeFailure + 1);
        if (provider === 'openrouter') await assert.rejects(speech.synthesize('Synthetic reply'));
        await adapters.models!.close();
      }
      const localChoice = createDefaultAdapters({
        OPENAI_API_KEY: 'fixture-openai',
        OPENROUTER_API_KEY: 'fixture-router',
        NOD_VAULT_KEY: key.toString('base64'),
      });
      await localChoice.models!.initialize();
      localChoice.models!.setRequestBudget(async () => async () => {});
      const { createPreferencesStore } = await import('../src/server/preferences.ts');
      const preferences = createPreferencesStore(pool, ownerId);
      const localProvider = localChoice.localSpeech as typeof localChoice.localSpeech &
        SpeechProvider & { transcribe: NonNullable<SpeechProvider['transcribe']> };
      let localCalls = 0;
      const localTranscribe = t.mock.method(
        localProvider,
        'transcribe',
        async (recording: Parameters<NonNullable<SpeechProvider['transcribe']>>[0]) => {
          localCalls++;
          assert.deepEqual(recording, audio);
          return 'Synthetic local transcription';
        },
      );
      const settings = Fastify();
      registerSpeechSettings(settings, {
        speech: createSpeech(localChoice.speech),
        preferences,
        inputFormat: localChoice.speechInputFormat,
      });
      try {
        await preferences.update({ speechVoice: 'local:bf_emma' });
        const beforeLocal = requests.length;
        assert.equal(
          await createSpeech(localChoice.speech).transcribe(audio),
          'Synthetic local transcription',
        );
        assert.equal(localCalls, 1);
        assert.equal(requests.length, beforeLocal);
        const localSettings = (await settings.inject('/api/speech')).json();
        assert.equal(localSettings.speechVoice, 'local:bf_emma');
        assert.equal(localSettings.transcriptionFormat, 'wav');
        await preferences.update({ speechVoice: null });
        speechFails = false;
        assert.equal(
          await createSpeech(localChoice.speech).transcribe(audio),
          'Synthetic transcription',
        );
        assert.equal(localCalls, 1);
        assert.equal(requests.length, beforeLocal + 1);
        assert.equal(requests.at(-1)?.url, 'https://api.openai.com/v1/audio/transcriptions');
        assert.equal((await settings.inject('/api/speech')).json().transcriptionFormat, undefined);
        const models = localChoice.models!.view();
        const audioConnection = models.connections.find((connection) =>
          connection.models.some((model) => model.audio),
        )!;
        const audioModel = audioConnection.models.find((model) => model.audio)!;
        await localChoice.models!.select({
          connectionId: audioConnection.id,
          modelId: audioModel.id,
          effort: audioModel.efforts[0],
        });
        assert.equal((await settings.inject('/api/speech')).json().transcriptionFormat, 'wav');
        await assert.rejects(
          localChoice.onboardingCurator!.curate({
            task: 'access',
            instructions: 'Check the synthetic owner request.',
            input: { request: 'Read the synthetic record.' },
          }),
          /action review model is unavailable/i,
        );
        assert.equal(checks.length, 1);
        assert.ok(checks.every((request) => request.model === 'gpt-6.2-sol'));
        assert.deepEqual(
          checks.map((request) => request.reasoning?.effort),
          ['medium'],
        );
        assert.equal(localChoice.models!.view().selection?.modelId, audioModel.id);
        await localChoice.models!.select(models.selection!);
        assert.equal((await settings.inject('/api/speech')).json().transcriptionFormat, undefined);
      } finally {
        localTranscribe.mock.restore();
        await preferences.update({ speechVoice: null });
        await settings.close();
        await localChoice.localSpeech!.close();
        await localChoice.models!.close();
      }
      speechFails = false;
      rejectedKeys.add('Bearer fixture-rejected');
      const reconnect = createDefaultAdapters({
        OPENAI_API_KEY: 'fixture-rejected',
        OPENROUTER_API_KEY: 'fixture-router',
        NOD_VAULT_KEY: key.toString('base64'),
      });
      try {
        await reconnect.models!.initialize();
        assert.equal(
          reconnect.models!.view().connections.find((item) => item.provider === 'openai')?.status,
          'reconnect',
        );
        assert.equal(
          await createSpeech(reconnect.speech).transcribe(audio),
          'Synthetic transcription',
        );
        assert.equal(requests.at(-1)?.key, 'Bearer fixture-router');
        assert.equal(
          reconnect.speech.voices?.some((voice) => voice.engine === 'OpenAI'),
          false,
        );
      } finally {
        await reconnect.localSpeech!.close();
        await reconnect.models!.close();
      }
      for (const provider of ['openai', 'openrouter'] as const) {
        const environment =
          provider === 'openai'
            ? { OPENAI_API_KEY: 'fixture-rejected' }
            : { OPENROUTER_API_KEY: 'fixture-rejected' };
        const unavailable = createDefaultAdapters({
          ...environment,
          NOD_VAULT_KEY: key.toString('base64'),
        });
        try {
          await unavailable.models!.initialize();
          assert.equal(unavailable.speech.configured, false);
          assert.equal(unavailable.speech.transcriptionConfigured, false);
          const before = requests.length;
          await assert.rejects(createSpeech(unavailable.speech).transcribe(audio));
          assert.equal(requests.length, before);
        } finally {
          await unavailable.localSpeech!.close();
          await unavailable.models!.close();
        }
        const connected = createDefaultAdapters({
          ...(provider === 'openai'
            ? { OPENAI_API_KEY: 'fixture-openai' }
            : { OPENROUTER_API_KEY: 'fixture-router' }),
          NOD_VAULT_KEY: key.toString('base64'),
        });
        let connection: string | undefined;
        try {
          await connected.models!.initialize();
          connection = await connected.models!.addKey(provider, `fixture-saved-${provider}`);
          const model = connected.models!.view().connections.find((item) => item.id === connection)!
            .models[0];
          await connected.models!.select({
            connectionId: connection,
            modelId: model.id,
            effort: model.efforts[0],
          });
          const service = createSpeech(connected.speech);
          assert.equal(await service.transcribe(audio), 'Synthetic transcription');
          assert.equal(requests.at(-1)?.key, `Bearer fixture-saved-${provider}`);
          await service.synthesize('Synthetic spoken reply');
          assert.equal(requests.at(-1)?.key, `Bearer fixture-saved-${provider}`);
        } finally {
          if (connection) await connected.models!.remove(connection);
          await connected.localSpeech!.close();
          await connected.models!.close();
        }
      }
      await assert.rejects(createSpeech(defaults.speech).transcribe(audio));
    } finally {
      speechRequest.mock.restore();
    }
    const directRequests: string[] = [];
    const directRequest = t.mock.method(
      globalThis,
      'fetch',
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        assert.equal(url.origin, 'https://api.elevenlabs.io');
        assert.equal(new Headers(init?.headers).get('xi-api-key'), 'fixture-persisted-speech-key');
        directRequests.push(url.pathname);
        if (url.pathname === '/v2/voices')
          return Response.json({
            voices: [{ voice_id: 'fixture_persisted_voice', name: 'Saved account voice' }],
            has_more: false,
          });
        if (url.pathname === '/v1/speech-to-text')
          return Response.json({ text: 'Synthetic headless voice message' });
        assert.equal(url.pathname, '/v1/text-to-speech/fixture_persisted_voice');
        return new Response(Buffer.from('synthetic headless reply'), {
          headers: { 'Content-Type': 'audio/mpeg' },
        });
      },
    );
    const savedSpeech = createDefaultAdapters({ NOD_VAULT_KEY: key.toString('base64') });
    const { createPreferencesStore } = await import('../src/server/preferences.ts');
    const speechPreferences = createPreferencesStore(pool, ownerId);
    let directConnection: string | undefined;
    try {
      await savedSpeech.models!.initialize();
      directConnection = await savedSpeech.models!.addKey(
        'elevenlabs',
        'fixture-persisted-speech-key',
      );
      await speechPreferences.update({ speechVoice: 'elevenlabs-direct:fixture_persisted_voice' });
      await savedSpeech.models!.close();
      for (const explicit of [true, false]) {
        const restarted = createDefaultAdapters({ NOD_VAULT_KEY: key.toString('base64') });
        try {
          const beforeRestart = directRequests.length;
          await restarted.models!.initialize();
          assert.equal(directRequests.length, beforeRestart);
          const speech = createSpeech(restarted.speech);
          assert.equal(speech.configured, true);
          assert.equal(speech.transcriptionConfigured, true);
          assert.deepEqual(speech.voices, []);
          assert.equal(speech.defaultVoice, undefined);
          assert.equal(await speech.transcribe(audio), 'Synthetic headless voice message');
          assert.deepEqual(directRequests.slice(beforeRestart), ['/v1/speech-to-text']);
          const voice = explicit ? (await speechPreferences.get()).speechVoice : null;
          const reply = await speech.synthesize(
            'Synthetic headless reply',
            undefined,
            voice ? { voice } : undefined,
          );
          assert.equal(reply.bytes.toString(), 'synthetic headless reply');
          assert.deepEqual(directRequests.slice(beforeRestart), [
            '/v1/speech-to-text',
            '/v2/voices',
            '/v1/text-to-speech/fixture_persisted_voice',
          ]);
        } finally {
          await restarted.localSpeech!.close();
          await restarted.models!.close();
        }
      }
    } finally {
      await speechPreferences.update({ speechVoice: null });
      if (directConnection) await savedSpeech.models!.remove(directConnection);
      await savedSpeech.localSpeech!.close();
      await savedSpeech.models!.close();
      directRequest.mock.restore();
    }
    for (const mode of [undefined, 'cloud']) {
      const cloud = await defaults.messagingSetup!.create({
        WHATSAPP_ENABLED: 'true',
        WHATSAPP_POLICY_CONFIRMED: 'true',
        WHATSAPP_ALLOWED_NUMBER: '34600000000',
        WHATSAPP_ACCESS_TOKEN: 'synthetic-meta-token',
        WHATSAPP_APP_SECRET: 'a'.repeat(32),
        WHATSAPP_PHONE_NUMBER_ID: '555000',
        WHATSAPP_VERIFY_TOKEN: 'synthetic-verify-token',
        ...(mode ? { WHATSAPP_MODE: mode } : {}),
      });
      assert.equal(cloud.pairing, undefined);
      assert.equal(cloud.channels.find((item) => item.id === 'whatsapp')?.accountId, '555000');
      await cloud.close();
    }
    await t.test(
      'default composition can opt in to the Cedar relay with a server bearer',
      async () => {
        const optedIn = createDefaultAdapters({
          NOD_AUTH_TOKEN: authToken,
          NOD_CEDAR_CHANNEL_ENABLED: 'true',
        });
        const transport = await optedIn.messagingSetup!.create({});
        try {
          assert.equal(defaults.messagingSetup!.cedarRelay, false);
          assert.equal(optedIn.messagingSetup!.cedarRelay, true);
          assert.deepEqual(transport.channels.map((item) => item.id).sort(), [
            'cedar',
            'telegram',
            'whatsapp',
          ]);
          assert.equal(
            transport.channels.find((item) => item.id === cedarChannel.id)
              ?.requiresExplicitMessages,
            true,
          );
        } finally {
          await transport.close();
          await optedIn.localSpeech!.close();
          await optedIn.models!.close();
        }
      },
    );
    await t.test('default composition re-creates an added channel with the built-ins', async () => {
      const closed: number[] = [];
      let generation = 0;
      const withCedar = createDefaultAdapters({}, undefined, {
        id: 'cedar',
        create() {
          const current = ++generation;
          return {
            channels: [
              {
                id: 'cedar',
                status: 'configured',
                missing: [],
                accountId: 'synthetic-companion',
                allowedSenderIds: ['synthetic-owner'],
              },
            ],
            async post() {
              return { id: String(current) };
            },
            async close() {
              closed.push(current);
            },
          };
        },
      });
      try {
        for (const expected of [1, 2]) {
          const live = await withCedar.messagingSetup!.create({});
          try {
            assert.deepEqual(live.channels.map(({ id }) => id).sort(), [
              'cedar',
              'telegram',
              'whatsapp',
            ]);
            assert.equal(
              (
                await live.post({
                  channelId: 'cedar',
                  accountId: 'synthetic-companion',
                  threadId: 'synthetic-inbox',
                  text: 'Synthetic delivery',
                })
              ).id,
              String(expected),
            );
          } finally {
            await live.close();
          }
        }
        assert.deepEqual(closed, [1, 2]);
      } finally {
        await withCedar.localSpeech!.close();
        await withCedar.models!.close();
      }
    });
    const channelVerifier = createChatSdkSetupVerifier();
    const verifier: ReturnType<typeof createChatSdkSetupVerifier> = {
      verify: async (provider, input) => {
        if (provider === 'whatsapp') return channelVerifier.verify(provider, input);
        return {
          environment: {
            TELEGRAM_ENABLED: 'true',
            TELEGRAM_BOT_TOKEN: '42:private-fixture',
            TELEGRAM_ALLOWED_USER_ID: '123',
          },
          summary: {
            provider: 'telegram' as const,
            enabled: true,
            accountName: 'Fixture bot',
            mode: 'polling' as const,
          },
        };
      },
    };
    const seedApp = Fastify();
    const saved = await createChannelSettings(pool, {
      ownerId: 'local-development',
      keyStore,
      verifier,
      apply: async () => {},
    });
    saved.registerRoutes(seedApp);
    assert.equal(
      (
        await seedApp.inject({
          method: 'PUT',
          url: '/api/channel-settings/telegram',
          payload: { botToken: 'fixture' },
        })
      ).statusCode,
      200,
    );
    await seedApp.close();
    const applied: Record<string, string>[] = [];
    const sent: string[] = [];
    const approvalMessages = new Map<string, string>();
    const acknowledgements: string[] = [];
    const whatsapp = new EventEmitter();
    const whatsappReplies: { jid: string; text: string }[] = [];
    const allowedNumber = '12025550101';
    let incomingFile: MessagingAttachment | undefined;
    let voiceCalls = 0;
    let cedarSpeechConfigured = true;
    let cedarSpeechTranscript = 'Synthetic Cedar voice request';
    const cedarSpeechInputs: { usageId: string; bytes: Buffer; mimeType: string }[] = [];
    let modelConfigured = false;
    let integrationsConfigured = false;
    const { createModelService } = await import('../src/server/models.ts');
    const { createDatabaseModelStore } = await import('../src/server/model-store.ts');
    const modelStore = createDatabaseModelStore({
      database: pool,
      ownerId: 'route-fixture',
      keyStore,
    });
    await modelStore.initialize();
    const exampleModel = (
      id: string,
      name: string,
      provider: string,
      api: string,
      baseUrl: string,
    ): ModelDefinition => ({
      choice: { id, name, efforts: ['off', 'low'], images: false, contextWindow: 32_768 },
      spec: { id, api, provider, baseUrl, input: ['text'] },
    });
    const models = createModelService({
      database: pool,
      ownerId: 'route-fixture',
      keyStore,
      backend: {
        async catalog(provider, _method, credential) {
          if (credential?.type === 'endpoint')
            return [
              exampleModel(
                'private-local-model-id',
                'Fixture local model',
                provider,
                'openai-completions',
                credential.url,
              ),
              exampleModel(
                'path-entry',
                '/Users/fixture/private/model',
                provider,
                'openai-completions',
                credential.url,
              ),
              exampleModel(
                'key-entry',
                'Model WXYZ',
                provider,
                'openai-completions',
                credential.url,
              ),
            ];
          if (provider === 'openai')
            return [
              exampleModel(
                'gpt-6.1-sol',
                'Fixture cloud model',
                provider,
                'openai-responses',
                'https://api.openai.com/v1',
              ),
              exampleModel(
                'ambiguous-1',
                'Duplicate model',
                provider,
                'openai-responses',
                'https://api.openai.com/v1',
              ),
              exampleModel(
                'ambiguous-2',
                'Duplicate model',
                provider,
                'openai-responses',
                'https://api.openai.com/v1',
              ),
            ];
          if (provider === 'openrouter')
            return [
              exampleModel(
                'gateway-model',
                'Fixture gateway model',
                provider,
                'openai-completions',
                'https://openrouter.ai/api/v1',
              ),
            ];
          assert.fail('No other provider is connected in the synthetic model fixture.');
        },
        signIn: async () => assert.fail('No model sign-in.'),
        authorize: () => assert.fail('No model authorization.'),
        exchange: async () => assert.fail('No model token exchange.'),
        refresh: async () => assert.fail('No model token refresh.'),
      },
      origin: `http://localhost:${port}`,
    });
    let publishSecrets: (values: string[]) => void;
    const onSecrets = models.onSecrets;
    t.mock.method(models, 'onSecrets', (observer: (values: string[]) => void) => {
      publishSecrets = observer;
      return onSecrets(observer);
    });
    const voiceUsageId = randomUUID();
    const feedbackSends: FeedbackEnvelope[] = [];
    const adapters: ApplicationAdapters = {
      feedback: {
        configured: true,
        recipient: 'feedback.example.test',
        async submit(envelope) {
          feedbackSends.push(envelope);
          return { submissionId: envelope.submissionId, status: 'submitted' };
        },
        async status(submissionId) {
          return { submissionId, status: 'submitted' };
        },
      },
      onboardingCurator: {
        id: 'fixture',
        configured: true,
        curate: async () => undefined,
      },
      agent: {
        open: async () => {
          throw new Error('No agent in fixture');
        },
        dispose: () => {},
      },
      computer: fakeComputer(),
      workspace: fakeWorkspace({
        open: () => {
          throw new Error('No workspace in fixture');
        },
      }),
      speech: {
        id: 'fixture',
        configured: true,
        get transcriptionConfigured() {
          return cedarSpeechConfigured;
        },
        transcribe: async (audio, _signal, report) => {
          const cedarVoice = audio.mimeType === 'audio/wav';
          const usageId = cedarVoice ? randomUUID() : voiceUsageId;
          if (cedarVoice) {
            cedarSpeechInputs.push({
              usageId,
              bytes: Buffer.from(audio.bytes),
              mimeType: audio.mimeType,
            });
          } else voiceCalls++;
          report?.({
            id: usageId,
            provider: 'fixture',
            category: 'agent',
            operation: 'transcribe',
            model: 'fixture',
            status: 'succeeded',
            durationMs: 1,
            costUsd: 0.4,
          });
          return cedarVoice ? cedarSpeechTranscript : 'Synthetic voice task answer';
        },
        synthesize: async () => ({
          bytes: Buffer.alloc(0),
          mimeType: 'audio/mpeg',
          fileName: 'fixture.mp3',
        }),
      },
      keyStore,
      models,
      model: {
        provider: 'fixture',
        name: 'fixture',
        get configured() {
          return modelConfigured;
        },
      },
      integrations: {
        id: 'fixture',
        get configured() {
          return integrationsConfigured;
        },
        webhooksConfigured: false,
        supportsSubscriptions: [],
        createSession: async () => {
          throw new Error('No integration');
        },
        deleteSession: async () => {},
        inspectAccount: async () => ({ active: false, service: 'gmail' }),
        deleteAccount: async () => {},
        parseCallback: () => {
          throw new Error('No integration');
        },
        subscribe: async () => ({ id: 'unused' }),
        unsubscribe: async () => {},
        verifyWebhook: async () => {
          throw new Error('No integration');
        },
        matchesSubscription: () => false,
      },
      messagingSetup: {
        verifier,
        cedarRelay: true,
        create: (environment) => {
          applied.push(environment);
          if (environment.WHATSAPP_MODE === 'linked') {
            type Factory = NonNullable<
              Parameters<typeof createWhatsAppLinkedTransport>[0]['createSocket']
            >;
            return createWhatsAppLinkedTransport({
              allowedNumber: environment.WHATSAPP_ALLOWED_NUMBER || undefined,
              allowedLid: environment.WHATSAPP_ALLOWED_LID || undefined,
              store: createChannelSessionStore({ pool, ownerId, keyStore }),
              createSocket: () =>
                ({
                  ev: whatsapp,
                  user: { id: '12025550102@s.whatsapp.net' },
                  signalRepository: {
                    lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null },
                  },
                  end: () => {},
                  sendPresenceUpdate: async () => {},
                  sendMessage: async (
                    jid: string,
                    content: { text?: string },
                    { messageId }: { messageId: string },
                  ) => {
                    if (content.text) whatsappReplies.push({ jid, text: content.text });
                    return { key: { id: messageId } };
                  },
                }) as unknown as ReturnType<Factory>,
            });
          }
          const transport: MessagingTransport = {
            channels: [
              {
                id: 'telegram',
                status: environment.TELEGRAM_ENABLED === 'true' ? 'configured' : 'disabled',
                missing: [],
                accountId: '42',
                allowedSenderIds: ['123'],
                supportsApprovalButtons: true,
              },
            ],
            receive: async (request) => {
              const body = JSON.parse(Buffer.from(request.body).toString());
              if (body.tap) {
                return {
                  status: 200,
                  body: { ok: true },
                  approvals: [
                    {
                      channelId: 'telegram',
                      accountId: '42',
                      senderId: '123',
                      threadId: 'telegram:123',
                      messageId: body.tap.messageId,
                      approved: body.tap.approved,
                      acknowledge: async (result) => {
                        acknowledgements.push(result);
                      },
                    },
                  ],
                };
              }
              return {
                status: 200,
                body: { ok: true },
                messages: [
                  {
                    channelId: 'telegram',
                    accountId: '42',
                    senderId: '123',
                    messageId: String(body.id),
                    threadId: 'telegram:123',
                    text: body.text,
                    attachments: incomingFile ? [incomingFile] : undefined,
                    replyToMessageId: body.replyTo,
                    sentAt: new Date(),
                  },
                ],
              };
            },
            post: async (message) => {
              sent.push(message.text);
              const id = 'fixture-sent-' + sent.length;
              if (message.approval) approvalMessages.set(message.text, id);
              return { id, ...(message.approval ? { approvalButtons: true as const } : {}) };
            },
            close: async () => {},
          };
          return transport;
        },
      },
    };
    const application = await createApplication(adapters, { workers: false, rateLimit: false });
    const headers = {
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
      cookie: `${accessCookie(port)}=${authToken}`,
    };
    const injectCedarUpload = (
      draft: object,
      bytes: Buffer[],
      wireHeaders: Record<string, string>,
    ) => {
      const boundary = `cedar-${randomUUID()}`;
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="message"\r\n\r\n${JSON.stringify(draft)}\r\n`,
        ),
        ...bytes.flatMap((file) => [
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="attachment"\r\nContent-Type: application/octet-stream\r\n\r\n`,
          ),
          file,
          Buffer.from('\r\n'),
        ]),
        Buffer.from(`--${boundary}--\r\n`),
      ]);
      return application.app.inject({
        method: 'POST',
        url: cedarChannel.attachmentsPath,
        payload,
        headers: {
          ...wireHeaders,
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'content-length': String(payload.length),
        },
      });
    };
    try {
      const { logFailure } = await import('../src/server/failure-log.ts');
      let failureText = 'Synthetic burst failed';
      application.app.get('/api/diagnostics-burst', async () => {
        for (let index = 0; index < 20; index++)
          logFailure('synthetic_burst', new Error(failureText));
        return { ok: true };
      });
      application.app.get('/api/diagnostics-check/:id', async () => {
        throw new Error(`Synthetic app render failed ${authToken} for example.person@example.com`);
      });
      await application.app.ready();
      const failedRequest = await application.app.inject({
        url: '/api/diagnostics-check/synthetic-private-record?email=other.person@example.com',
        headers,
      });
      assert.equal(failedRequest.statusCode, 500);
      assert.equal(failedRequest.body.includes(authToken), false);
      const diagnostics = await application.app.inject({
        method: 'POST',
        url: '/api/feedback/report',
        headers,
        payload: {
          errors: [
            {
              type: 'render',
              ageMs: 100,
              message: 'View failed for example.person@example.com',
              stack: 'Error: synthetic renderer stack',
            },
          ],
        },
      });
      assert.equal(diagnostics.statusCode, 200);
      const diagnosticReport = JSON.parse(diagnostics.json().content);
      assert.equal(diagnosticReport.coverage.contentIncluded, true);
      const failure = diagnosticReport.failures.find(
        (entry: any) => entry.data?.event === 'request_failed',
      );
      assert.ok(failure);
      assert.match(failure.data.error.message, /Synthetic app render failed/);
      assert.equal(failure.data.context.status, 500);
      assert.equal(failure.data.context.operation, 'api diagnostics-check :id');
      assert.match(diagnosticReport.clientErrors[0].data.message, /View failed/);
      assert.doesNotMatch(
        diagnostics.json().content,
        /example.person@example.com|other.person@example.com|synthetic-private-record/,
      );
      assert.equal(diagnostics.json().content.includes(authToken), false);
      for (const [name, section] of Object.entries(diagnosticReport.coverage.sections))
        assert.equal((section as { status: string }).status, 'collected', name);
      const logDirectory = join(
        dataRoot,
        'feedback-logs',
        createHash('sha256').update('local-development').digest('hex'),
      );
      const journal = async () =>
        (
          await Promise.all(
            [logDirectory, `${logDirectory}-failures`].map(async (directory) =>
              Promise.all(
                (await readdir(directory))
                  .filter((name) => name.endsWith('.jsonl'))
                  .map((name) => readFile(join(directory, name), 'utf8')),
              ),
            ),
          )
        )
          .flat()
          .join('')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      const persisted = await journal();
      assert.ok(persisted.some((entry) => entry.data?.event === 'request_failed'));
      assert.equal(JSON.stringify(persisted).includes(authToken), false);
      const flushJournal = async () => {
        assert.equal(
          (
            await application.app.inject({
              method: 'POST',
              url: '/api/feedback/report',
              headers,
              payload: {},
            })
          ).statusCode,
          200,
        );
      };
      let profileReads = 0;
      let releaseProfile!: () => void;
      const profileGate = new Promise<void>((resolve) => {
        releaseProfile = resolve;
      });
      const query = pool.query.bind(pool);
      const profileQuery = t.mock.method(pool, 'query', async (...args: any[]) => {
        if (String(args[0]).includes('FROM preferences WHERE owner_id=$1')) {
          profileReads++;
          await profileGate;
        }
        return (query as any)(...args);
      });
      try {
        assert.equal(
          (await application.app.inject({ url: '/api/diagnostics-burst', headers })).statusCode,
          200,
        );
        assert.equal(profileReads, 1);
      } finally {
        releaseProfile();
        profileQuery.mock.restore();
      }
      await flushJournal();
      assert.equal(
        (await journal()).filter((entry) => entry.data?.event === 'synthetic_burst').length,
        20,
      );
      integrationsConfigured = true;
      const connectionId = randomUUID();
      await pool.query(
        `INSERT INTO app_connections(id,owner_id,slug,account_id,provider_id,account_name)
         VALUES($1,'local-development','gmail','fixture-account','fixture','Maribel Exampleton')`,
        [connectionId],
      );
      await application.triage.updatePreferences({ locale: 'en-US' });
      publishSecrets!(['synthetic-updated-key']);
      failureText = 'Synthetic updated failure for Maribel Exampleton: synthetic-updated-key';
      assert.equal(
        (await application.app.inject({ url: '/api/diagnostics-burst', headers })).statusCode,
        200,
      );
      await flushJournal();
      const updatedEntries = (await journal()).filter((entry) =>
        entry.data?.error?.message?.includes('Synthetic updated failure'),
      );
      assert.equal(updatedEntries.length, 20);
      assert.doesNotMatch(
        JSON.stringify(updatedEntries),
        /Maribel|Exampleton|synthetic-updated-key/,
      );
      publishSecrets!(['synthetic-newest-key']);
      failureText =
        'Synthetic credential update failure for Maribel Exampleton: synthetic-updated-key synthetic-newest-key';
      assert.equal(
        (await application.app.inject({ url: '/api/diagnostics-burst', headers })).statusCode,
        200,
      );
      await flushJournal();
      const credentialEntries = (await journal()).filter((entry) =>
        entry.data?.error?.message?.includes('Synthetic credential update failure'),
      );
      assert.equal(credentialEntries.length, 20);
      assert.doesNotMatch(
        JSON.stringify(credentialEntries),
        /Maribel|Exampleton|synthetic-updated-key|synthetic-newest-key/,
      );
      await pool.query('DELETE FROM app_connections WHERE id=$1', [connectionId]);
      integrationsConfigured = false;
      assert.equal(
        (
          await application.app.inject({
            url: '/api/channel-settings/whatsapp/pairing',
            headers,
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await application.app.inject({
            url: '/api/channel-settings/whatsapp/pairing',
            headers: { host: headers.host },
          })
        ).statusCode,
        401,
      );
      assert.equal(
        (
          await application.app.inject({
            method: 'POST',
            url: '/api/channel-settings/whatsapp/pairing',
            headers: { ...headers, origin: 'https://attacker.example' },
            payload: {},
          })
        ).statusCode,
        403,
      );
      for (const route of analyticsRoutes.keys()) {
        const [method, url] = route.split(' ');
        assert.ok(application.app.hasRoute({ method: method as 'GET', url }), route);
      }
      assert.equal(applied[0].TELEGRAM_BOT_TOKEN, '42:private-fixture');
      const telegram = (payload: object) =>
        application.app.inject({
          method: 'POST',
          url: '/api/webhooks/telegram',
          headers: { host: headers.host, 'content-type': 'application/json' },
          payload,
        });
      const send = (id: number, text: string, replyTo?: string) => telegram({ id, text, replyTo });
      assert.equal((await send(1, 'Fixture request')).statusCode, 200);
      await application.channels!.drain();
      const first = (await pool.query('SELECT id,thread_id,channel FROM turns')).rows[0];
      assert.match(first.channel, /^telegram:[a-f0-9]{32}$/);
      await pool.query(
        "UPDATE turns SET status='waiting',waiting_reason='question',finished_at=now() WHERE id=$1",
        [first.id],
      );
      await pool.query(
        "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) SELECT $1,owner_id,'assistant','Which city?',thread_id,id FROM turns WHERE id=$2",
        [randomUUID(), first.id],
      );
      await application.channels!.drain();
      assert.deepEqual(sent, ['Which city?']);
      assert.equal((await send(2, 'I live in Lisbon')).statusCode, 200);
      await application.channels!.drain();
      const turns = (
        await pool.query(
          "SELECT id,thread_id,channel FROM turns WHERE source='user' ORDER BY created_at",
        )
      ).rows;
      assert.equal(turns.length, 2);
      assert.equal(turns[1].thread_id, first.thread_id);
      assert.equal(turns[1].channel, first.channel);
      assert.equal(
        (await pool.query('SELECT turn_id FROM channel_inbox WHERE source_id LIKE $1', ['%:2']))
          .rows[0].turn_id,
        turns[1].id,
      );
      const taskTurn = randomUUID();
      const taskSession = randomUUID();
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,parent_turn_id,source,prompt,status,waiting_reason,background,channel,channel_source_id)
         VALUES($1,'local-development',$2,$3,$4,'task','Synthetic task','waiting','question',true,$5,'channel:telegram:42:2')`,
        [taskTurn, first.thread_id, taskSession, first.id, first.channel],
      );
      await pool.query(
        `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id)
         VALUES($1,'local-development','assistant','Synthetic task question',$2,$3)`,
        [randomUUID(), first.thread_id, taskTurn],
      );
      await application.channels!.drain();
      incomingFile = {
        name: 'voice.ogg',
        mimeType: 'audio/ogg',
        size: 1,
        voice: true,
        read: async () => new Uint8Array([1]),
      };
      modelConfigured = true;
      assert.equal((await send(9, '', `fixture-sent-${sent.length}`)).statusCode, 200);
      await application.channels!.drain();
      assert.equal((await send(9, '', `fixture-sent-${sent.length}`)).statusCode, 200);
      const voiceUsage = (
        await pool.query(
          `SELECT m.turn_id,m.session_id,m.created_at<u.created_at AS before_turn FROM model_usage m
         JOIN turns u ON u.id=m.turn_id WHERE m.id=$1 AND m.owner_id='local-development'`,
          [voiceUsageId],
        )
      ).rows[0];
      assert.equal(voiceCalls, 1);
      assert.equal(voiceUsage.session_id, taskSession);
      assert.equal(voiceUsage.before_turn, true);
      assert.deepEqual(
        await createLedger({ pool, ownerId: 'local-development' }).checkIn(
          taskSession,
          voiceUsage.turn_id,
        ),
        { budgetUsd: 5, spentUsd: 0.4 },
      );
      let resetThreadId = first.thread_id;
      for (const [id, voice] of [
        [10, false],
        [11, true],
      ] as const) {
        let releaseUpload!: () => void;
        let startUpload!: () => void;
        const heldUpload = new Promise<void>((resolve) => {
          releaseUpload = resolve;
        });
        const uploadStarted = new Promise<void>((resolve) => {
          startUpload = resolve;
        });
        let uploadReads = 0;
        const name = voice ? 'reset-voice.ogg' : 'reset-image.png';
        incomingFile = {
          name,
          mimeType: voice ? 'audio/ogg' : 'image/png',
          size: 1,
          voice,
          read: async () => {
            uploadReads++;
            startUpload();
            await heldUpload;
            return new Uint8Array([1]);
          },
        };
        const intake = send(id, 'Media before reset');
        await uploadStarted;
        try {
          const reset = await application.app.inject({
            method: 'POST',
            url: '/api/conversation/reset',
            headers,
            payload: { threadId: resetThreadId },
          });
          assert.equal(reset.statusCode, 200, reset.body);
          resetThreadId = reset.json().threadId;
        } finally {
          releaseUpload();
        }
        assert.equal((await intake).statusCode, 200);
        await application.channels!.drain();
        assert.equal((await send(id, 'Media before reset')).statusCode, 200);
        assert.equal(uploadReads, 1);
        const source = `channel:telegram:42:${id}`;
        assert.equal(
          (await pool.query('SELECT state FROM channel_inbox WHERE source_id=$1', [source])).rows[0]
            .state,
          'discarded',
        );
        assert.equal(
          (await pool.query('SELECT id FROM artifacts WHERE name=$1', [name])).rowCount,
          0,
        );
        assert.equal(
          (await pool.query('SELECT id FROM turns WHERE channel_source_id=$1', [source])).rowCount,
          0,
        );
        assert.equal(voiceCalls, 1);
      }
      incomingFile = undefined;
      await t.test('Telegram approval taps answer the exact saved question once', async () => {
        assert.equal((await send(12, 'Review two synthetic changes')).statusCode, 200);
        await application.channels!.drain();
        const channelSource = 'channel:telegram:42:12';
        const request = (
          await pool.query('SELECT turn_id,message_id FROM channel_inbox WHERE source_id=$1', [
            channelSource,
          ])
        ).rows[0];
        const proposals = [];
        for (const draft of ['first', 'second', 'expired']) {
          const turnId = randomUUID();
          const messageId = randomUUID();
          const approvalId = randomUUID();
          const question = `Apply the ${draft} synthetic change?`;
          await pool.query(
            `WITH proposal_turn AS (
               INSERT INTO turns(id,owner_id,thread_id,parent_turn_id,source,prompt,status,waiting_reason,background,channel,channel_source_id)
               SELECT $1,owner_id,thread_id,id,'task',$2,'waiting','question',true,channel,$3 FROM turns WHERE id=$4
               RETURNING id,owner_id,thread_id
             ), confirmation AS (
               INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id)
               SELECT $5,owner_id,'assistant',$6,thread_id,id FROM proposal_turn
               RETURNING id,owner_id,thread_id,turn_id
             )
             INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,source_message_id,confirmation_message_id)
             SELECT $7,owner_id,thread_id,turn_id,'NOD_notification_preferences_update',$8,$9,id FROM confirmation`,
            [
              turnId,
              `Review the ${draft} change`,
              channelSource,
              request.turn_id,
              messageId,
              question,
              approvalId,
              { notificationRule: draft },
              request.message_id,
            ],
          );
          proposals.push({ approvalId, messageId, question });
        }
        await application.channels!.drain();

        const [first, second, expired] = proposals;
        const firstProviderId = approvalMessages.get(first.question);
        const secondProviderId = approvalMessages.get(second.question);
        assert.ok(firstProviderId);
        assert.ok(secondProviderId);
        const tap = async (messageId: string, approved: boolean) => {
          const response = await telegram({ tap: { messageId, approved } });
          assert.equal(response.statusCode, 200, response.body);
        };
        const answers = async () =>
          (
            await pool.query(
              `SELECT a.status,m.reply_to_message_id,m.approval_answer,r.id=a.execution_turn_id AS exact_resume
               FROM approvals a
               LEFT JOIN turns r ON r.parent_turn_id=a.turn_id AND r.source='resume'
               LEFT JOIN messages m ON m.id=r.message_id
               WHERE a.id=ANY($1::uuid[]) ORDER BY array_position($1::uuid[],a.id)`,
              [[first.approvalId, second.approvalId]],
            )
          ).rows;
        const accepted = {
          status: 'confirmed',
          reply_to_message_id: first.messageId,
          approval_answer: true,
          exact_resume: true,
        };
        await tap(firstProviderId, true);
        await tap(firstProviderId, false);
        assert.deepEqual(await answers(), [
          accepted,
          {
            status: 'pending',
            reply_to_message_id: null,
            approval_answer: null,
            exact_resume: null,
          },
        ]);
        await tap(secondProviderId, false);
        await tap(secondProviderId, true);
        assert.deepEqual(await answers(), [
          accepted,
          {
            status: 'declined',
            reply_to_message_id: second.messageId,
            approval_answer: false,
            exact_resume: true,
          },
        ]);
        assert.deepEqual(acknowledgements, ['recorded', 'answered', 'recorded', 'answered']);

        const expiredProviderId = approvalMessages.get(expired.question)!;
        await pool.query(
          "UPDATE turns SET status='cancelled' FROM approvals a WHERE a.id=$1 AND turns.id=a.turn_id",
          [expired.approvalId],
        );
        await tap(expiredProviderId, true);
        await tap(expiredProviderId, false);
        assert.deepEqual(acknowledgements.slice(4), ['expired', 'expired']);
        assert.deepEqual(
          (
            await pool.query(
              `SELECT a.status,EXISTS (SELECT 1 FROM turns r WHERE r.parent_turn_id=a.turn_id AND r.source='resume') AS resumed
               FROM approvals a WHERE a.id=$1`,
              [expired.approvalId],
            )
          ).rows,
          [{ status: 'pending', resumed: false }],
        );
      });
      const disabled = await application.app.inject({
        method: 'DELETE',
        url: '/api/channel-settings/telegram',
        headers,
      });
      assert.equal(disabled.statusCode, 200);
      assert.deepEqual(applied.at(-1), { TELEGRAM_ENABLED: 'false' });
      assert.equal((await send(3, 'New task')).statusCode, 404);
      await t.test('WhatsApp handles a pairing code and first request in one batch', async () => {
        const linked = await application.app.inject({
          method: 'PUT',
          url: '/api/channel-settings/whatsapp',
          headers,
          payload: { mode: 'linked', policyConfirmed: true },
        });
        assert.equal(linked.statusCode, 200, linked.body);
        const channels = application.channels!;
        const waitFor = async (check: () => Promise<boolean> | boolean) => {
          for (let attempt = 0; attempt < 100 && !(await check()); attempt++)
            await new Promise((resolve) => setTimeout(resolve, 20));
          assert.equal(await check(), true);
        };
        await channels.pairing();
        whatsapp.emit('connection.update', { connection: 'open' });
        assert.equal((await channels.pairing()).state, 'connected');
        const phone = await application.app.inject({
          method: 'POST',
          url: '/api/channel-settings/whatsapp/phone',
          headers,
          payload: {},
        });
        assert.equal(phone.statusCode, 200, phone.body);
        const code = new URL(phone.json().pairingUrl).searchParams.get('text')!;
        const lid = '77777777@lid';
        const envelope = (id: string, text: string) => ({
          key: { id, remoteJid: lid, fromMe: false, addressingMode: 'lid' },
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { conversation: text },
        });
        const text = 'A request from WhatsApp';
        const wrongCode = (code[0] === 'A' ? 'B' : 'A') + code.slice(1);
        const appliedBefore = applied.length;
        whatsapp.emit('messages.upsert', {
          type: 'notify',
          messages: [
            envelope('wrong-code', wrongCode),
            envelope('before-code', 'A request before linking'),
            envelope('code', code),
            envelope('private-request', text),
          ],
        });
        await channels.drain();
        await waitFor(
          async () =>
            (await application.app.inject({ url: '/api/channel-settings', headers }))
              .json()
              .channels.find((item: { provider: string }) => item.provider === 'whatsapp')
              ?.pairedUser !== undefined,
        );
        assert.equal(applied.length, appliedBefore);
        const history = await application.app.inject({ url: '/api/messages', headers });
        assert.equal(history.statusCode, 200);
        const messages: { role: string; text: string; id: string }[] = history.json().messages;
        const message = messages.find((item) => item.role === 'user' && item.text === text);
        assert.ok(message);
        assert.equal(
          messages.some((item) =>
            [wrongCode, code, 'before linking'].some((value) => item.text.includes(value)),
          ),
          false,
        );
        const reply = 'A reply from Nod';
        await pool.query(
          `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id)
           SELECT $1,owner_id,'assistant',$2,thread_id,turn_id FROM messages WHERE id=$3`,
          [randomUUID(), reply, message.id],
        );
        await channels.drain();
        assert.deepEqual(
          whatsappReplies.filter((item) => item.text === reply),
          [{ jid: lid, text: reply }],
        );
        assert.ok(whatsappReplies.every((item) => item.jid === lid));
      });
      await t.test(
        'registered text starts independent work and leaves exact approval and choice controls usable',
        async () => {
          const { createRegisteredMessagingTransport } =
            await import('../src/providers/chat-sdk/combined.ts');
          const { ownerChatRevision, recentOwnerWords } =
            await import('../src/server/owner-instructions.ts');
          const { turnOrigin } = await import('../src/server/approvals.ts');
          const { clearChatContext } = await import('../src/server/thread.ts');
          const channel = {
            id: 'cedar',
            status: 'configured' as const,
            missing: [],
            accountId: 'fixture-companion',
            allowedSenderIds: ['fixture-phone'],
            supportsApprovalButtons: true,
            supportsChoiceButtons: true,
          };
          const inbox: InboundNewMessage[] = [];
          const taps: InboundApproval[] = [];
          const choices: InboundInteraction[] = [];
          const outbound: Array<Parameters<MessagingTransport['post']>[0] & { id: string }> = [];
          const channels = application.channels!;
          await channels.replaceTransport(
            createRegisteredMessagingTransport(channel.id, {
              channels: [channel],
              async poll(_accept, _pair, _react, approve, interact, acceptNew) {
                assert.ok(acceptNew && approve && interact);
                for (const message of inbox.splice(0)) await acceptNew(message);
                for (const tap of taps.splice(0)) await approve(tap);
                for (const choice of choices.splice(0)) await interact(choice);
              },
              async post(input) {
                const id = 'fixture-cedar-' + outbound.length;
                outbound.push({ ...input, id });
                return { id, ...(input.approval ? { approvalButtons: true as const } : {}) };
              },
              async close() {},
            }),
          );
          const read = async () => {
            const response = await application.app.inject({ url: '/api/state', headers });
            assert.equal(response.statusCode, 200, response.body);
            const { threadId, chatClearedAt } = response.json();
            return {
              threadId: threadId as string,
              chatClearedAt: (chatClearedAt ?? null) as string | null,
            };
          };
          const snapshot = await read();
          const identity = {
            channelId: channel.id,
            accountId: channel.accountId,
            senderId: channel.allowedSenderIds[0],
            threadId: 'fixture-room',
          };
          const sendNew = (messageId: string, text: string, newMessage = snapshot) => {
            inbox.push({ ...identity, messageId, text, newMessage, sentAt: new Date() });
          };
          const row = async (id: string) =>
            (
              await pool.query(
                `SELECT i.state,i.turn_id,i.message_id,u.session_id,u.parent_turn_id,u.explicit_new,i.channel
             FROM channel_inbox i LEFT JOIN turns u ON u.id=i.turn_id WHERE i.source_id=$1`,
                ['channel:cedar:fixture-companion:' + id],
              )
            ).rows[0];
          const oldRevision = await ownerChatRevision(pool, ownerId, snapshot.threadId);
          sendNew('approval-root', 'Review an example change');
          sendNew('choice-root', 'Prepare an example choice');
          await channels.drain();
          const approval = await row('approval-root');
          const question = await row('choice-root');
          for (const request of [approval, question]) {
            assert.equal(request.state, 'submitted');
            assert.equal(request.turn_id, request.session_id);
            assert.equal(request.parent_turn_id, null);
            assert.equal(request.explicit_new, true);
          }
          assert.notEqual(approval.session_id, question.session_id);
          await pool.query(
            "UPDATE turns SET status='waiting',waiting_reason='approval' WHERE id=$1",
            [approval.turn_id],
          );
          await pool.query(
            "UPDATE turns SET status='waiting',waiting_reason='question' WHERE id=$1",
            [question.turn_id],
          );
          const approvalId = randomUUID();
          const approvalMessageId = randomUUID();
          const questionMessageId = randomUUID();
          const interactionId = randomUUID();
          const option = { id: randomUUID(), label: 'Sample', description: 'A synthetic choice' };
          await pool.query(
            `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,answer_choices) VALUES
           ($1,$2,'assistant','Apply the synthetic change?',$3,$4,NULL),
           ($5,$2,'assistant','Choose a synthetic label.',$3,$6,$7)`,
            [
              approvalMessageId,
              ownerId,
              snapshot.threadId,
              approval.turn_id,
              questionMessageId,
              question.turn_id,
              JSON.stringify({ options: [option], multiple: false }),
            ],
          );
          await pool.query(
            `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,source_message_id,confirmation_message_id)
           VALUES($1,$2,$3,$4,'NOD_notification_preferences_update',$5,$6,$7)`,
            [
              approvalId,
              ownerId,
              snapshot.threadId,
              approval.turn_id,
              { notificationRule: 'Example' },
              approval.message_id,
              approvalMessageId,
            ],
          );
          await pool.query(
            `INSERT INTO card_interactions(id,owner_id,thread_id,message_id,turn_id,session_id,options,multiple,status)
           VALUES($1,$2,$3,$4,$5,$5,$6,false,'open')`,
            [
              interactionId,
              ownerId,
              snapshot.threadId,
              questionMessageId,
              question.turn_id,
              JSON.stringify([option]),
            ],
          );
          await channels.drain();
          const deliveredApproval = outbound.find((item) => item.approval);
          const deliveredQuestion = outbound.find((item) => item.interaction?.id === interactionId);
          assert.ok(deliveredApproval && deliveredQuestion);

          sendNew('yes', 'yes');
          sendNew('yes', 'yes');
          sendNew('clear-command', '/clear');
          sendNew('private-input', 'The código 123 needs attention later.');
          sendNew('ordinary-number', 'What happened in 2024? Check the code review for PR 482.');
          sendNew('error-code', 'Why did that request return error code 404?');
          sendNew('task-root', 'Track the synthetic release.');
          await channels.drain();
          const message = await row('yes');
          assert.equal(message.state, 'submitted');
          assert.equal(message.turn_id, message.session_id);
          assert.equal(message.parent_turn_id, null);
          assert.equal((await row('clear-command')).state, 'submitted');
          const privateInput = await row('private-input');
          assert.equal(privateInput.state, 'discarded');
          assert.equal(privateInput.turn_id, null);
          assert.equal(
            (
              await pool.query('SELECT text FROM channel_inbox WHERE message_id=$1', [
                privateInput.message_id,
              ])
            ).rows[0].text,
            '',
          );
          assert.ok(outbound.some((item) => item.text.includes('Enter verification codes in Nod')));
          assert.equal((await row('ordinary-number')).state, 'submitted');
          assert.equal((await row('error-code')).state, 'submitted');
          assert.deepEqual(await read(), snapshot);
          assert.equal(await ownerChatRevision(pool, ownerId, snapshot.threadId), oldRevision);
          assert.equal(
            await ownerChatRevision(pool, ownerId, snapshot.threadId, question.session_id),
            question.message_id,
          );
          const origin = await turnOrigin(message.turn_id);
          assert.equal(origin?.explicitSession, message.session_id);
          const words = await recentOwnerWords(
            pool,
            ownerId,
            snapshot.threadId,
            [message.message_id],
            null,
            true,
          );
          const newEvidence = words.words.userMessages?.find(
            (entry) => entry.id === message.message_id,
          );
          assert.equal(newEvidence?.canAuthorize, false);
          assert.equal(newEvidence?.replyTo, undefined);
          assert.deepEqual(words.evidence(message.message_id).messages, []);
          const oldWords = await recentOwnerWords(pool, ownerId, snapshot.threadId, [
            question.message_id,
          ]);
          assert.equal(
            oldWords.words.userMessages?.find((entry) => entry.id === message.message_id)
              ?.canAuthorize,
            false,
          );

          const approvalState = async () =>
            (
              await pool.query('SELECT status,execution_turn_id FROM approvals WHERE id=$1', [
                approvalId,
              ])
            ).rows[0];
          const questionState = async () =>
            (await pool.query('SELECT status FROM card_interactions WHERE id=$1', [interactionId]))
              .rows[0].status;
          assert.equal((await approvalState()).status, 'pending');
          assert.equal(await questionState(), 'open');
          const acknowledged: string[] = [];
          const acknowledge = async (result: string) => {
            acknowledged.push(result);
          };
          taps.push({ ...identity, messageId: deliveredApproval.id, approved: true, acknowledge });
          choices.push({
            ...identity,
            messageId: deliveredQuestion.id,
            interactionId,
            optionIndex: 0,
            acknowledge,
          });
          await channels.drain();
          assert.deepEqual(acknowledged, ['recorded', 'recorded']);
          const decision = await approvalState();
          assert.equal(decision.status, 'confirmed');
          assert.equal(await questionState(), 'selected');
          const resumed = (
            await pool.query('SELECT session_id,parent_turn_id FROM turns WHERE id=$1', [
              decision.execution_turn_id,
            ])
          ).rows[0];
          assert.deepEqual(resumed, {
            session_id: approval.session_id,
            parent_turn_id: approval.turn_id,
          });

          const { createTasks } = await import('../src/server/tasks.ts');
          const tasks = createTasks({ pool, ownerId });
          const taskRoot = await row('task-root');
          await pool.query("UPDATE turns SET status='running' WHERE id=$1", [taskRoot.turn_id]);
          const task = await tasks.execute(
            {
              threadId: snapshot.threadId,
              turnId: taskRoot.turn_id,
            },
            {
              action: 'start',
              title: 'Track a synthetic release',
              doneWhen: 'The synthetic release is tracked',
            },
            taskRoot.message_id,
          );
          assert.ok('id' in task);
          const taskId = task.id;
          const taskState = async () =>
            (
              await pool.query(
                `SELECT t.state,t.session_id,u.status FROM tasks t JOIN turns u ON u.id=t.turn_id
               WHERE t.owner_id=$1 AND t.id=$2`,
                [ownerId, taskId],
              )
            ).rows[0];
          assert.deepEqual(await taskState(), {
            state: 'open',
            session_id: taskId,
            status: 'queued',
          });
          assert.notEqual(taskId, taskRoot.session_id);

          const clearedBrowsers: string[] = [];
          await clearChatContext(snapshot.threadId, randomUUID(), {
            acknowledge: false,
            async clearBrowser(id) {
              clearedBrowsers.push(id);
            },
          });
          assert.ok(clearedBrowsers.includes(taskRoot.session_id));
          assert.ok(!clearedBrowsers.includes(taskId));
          assert.equal((await taskState()).state, 'open');
          assert.equal((await taskState()).status, 'queued');
          const cleared = await read();
          assert.notEqual(cleared.chatClearedAt, snapshot.chatClearedAt);
          assert.equal(
            (await pool.query('SELECT status FROM turns WHERE id=$1', [message.turn_id])).rows[0]
              .status,
            'cancelled',
          );
          sendNew('stale', 'Old conversation snapshot');
          sendNew('bad-marker', 'Old marker format', {
            ...cleared,
            chatClearedAt: new Date(cleared.chatClearedAt!).toISOString(),
          });
          sendNew('current', 'Continue after clearing', cleared);
          await channels.drain();
          assert.equal((await row('stale')).state, 'discarded');
          assert.equal((await row('bad-marker')).state, 'discarded');
          assert.equal((await row('current')).state, 'submitted');
          sendNew('update-task', 'Tell the synthetic task to continue.', cleared);
          sendNew('stop-tasks', 'Stop the synthetic tasks.', cleared);
          await channels.drain();
          const update = await row('update-task');
          const stop = await row('stop-tasks');
          await pool.query("UPDATE turns SET status='running' WHERE id=ANY($1::uuid[])", [
            [update.turn_id, stop.turn_id],
          ]);
          await tasks.execute(
            { threadId: snapshot.threadId, turnId: update.turn_id },
            {
              action: 'reply',
              ids: [taskId],
            },
            update.message_id,
          );
          assert.equal(
            (
              await pool.query(
                "SELECT session_id FROM turns WHERE owner_id=$1 AND message_id=$2 AND source='task'",
                [ownerId, update.message_id],
              )
            ).rows[0].session_id,
            taskId,
          );
          await tasks.execute(
            { threadId: snapshot.threadId, turnId: stop.turn_id },
            {
              action: 'stop',
            },
            stop.message_id,
          );
          assert.equal((await taskState()).state, 'cancelled');
          assert.equal(
            (await pool.query('SELECT status FROM turns WHERE id=$1', [stop.turn_id])).rows[0]
              .status,
            'running',
          );
        },
      );
      await t.test(
        'the Cedar relay accepts bearer-authenticated chat and reconciles only exact requests',
        async () => {
          const { createCedarTransport } = await import('../src/providers/chat-sdk/cedar.ts');
          const { createRegisteredMessagingTransport } =
            await import('../src/providers/chat-sdk/combined.ts');
          const { clearChatContext } = await import('../src/server/thread.ts');
          const channels = application.channels!;
          await channels.replaceTransport(
            createRegisteredMessagingTransport(cedarChannel.id, createCedarTransport()),
          );
          const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
          const snapshot = async () => {
            const response = await application.app.inject({ url: '/api/state', headers: bearer });
            assert.equal(response.statusCode, 200, response.body);
            const state = response.json();
            return {
              threadId: state.threadId as string,
              chatClearedAt: (state.chatClearedAt ?? null) as string | null,
            };
          };
          const getStatus = (wireHeaders: Record<string, string>, activity = false) =>
            application.app.inject({
              url: cedarChannel.statusPath + (activity ? '?activity=1' : ''),
              headers: wireHeaders,
            });
          const send = (payload: Record<string, unknown>, wireHeaders = bearer) =>
            application.app.inject({
              method: 'POST',
              url: cedarChannel.messagesPath,
              headers: wireHeaders,
              payload,
            });
          const state = await snapshot();
          const message = {
            ...state,
            messageId: randomUUID(),
            text: 'Summarize the synthetic release in 120 words.',
            queuedOffline: true,
          };
          assert.equal((await getStatus(headers)).statusCode, 401);
          assert.equal((await getStatus(headers, true)).statusCode, 401);
          assert.equal(
            (await getStatus({ ...bearer, authorization: 'Bearer synthetic-wrong-key' }))
              .statusCode,
            401,
          );
          assert.equal(
            (await send(message, { host: headers.host, authorization: '' })).statusCode,
            401,
          );
          assert.deepEqual((await getStatus(bearer)).json(), { version: 1, messages: true });
          assert.deepEqual(
            (
              await application.app.inject({
                url: cedarChannel.statusPath + '?queueing=1',
                headers: bearer,
              })
            ).json(),
            { version: 1, messages: true, stableMessageIds: true },
          );
          assert.equal((await send({ ...message, channel: 'telegram' })).statusCode, 400);
          assert.equal((await send({ ...message, queuedOffline: false })).statusCode, 400);
          assert.equal(
            (await send({ ...message, replyToMessageId: randomUUID() })).statusCode,
            400,
          );
          const accepted = await send(message);
          assert.equal(accepted.statusCode, 202, accepted.body);
          const receipt = accepted.json();
          assert.equal(receipt.messageId, message.messageId);
          await channels.drain();
          const saved = (
            await pool.query(
              `SELECT i.turn_id,u.explicit_new,u.session_id,m.text,i.received_at,i.channel FROM channel_inbox i
             JOIN turns u ON u.id=i.turn_id AND u.owner_id=i.owner_id
             JOIN messages m ON m.id=i.message_id AND m.owner_id=i.owner_id WHERE i.message_id=$1`,
              [receipt.messageId],
            )
          ).rows[0];
          assert.equal(saved.explicit_new, true);
          assert.equal(saved.session_id, saved.turn_id);
          assert.equal(saved.text, message.text);
          assert.equal(await channels.ownerChannel(), 'web');
          for (const fixture of [
            { owner: 'another-synthetic-owner', provider: cedarChannel.id, state: 'submitted' },
            { owner: ownerId, provider: 'telegram', state: 'submitted' },
            { owner: ownerId, provider: cedarChannel.id, state: 'discarded' },
          ]) {
            await pool.query(
              `INSERT INTO channel_inbox(source_id,provider,account_id,sender_id,thread_id,text,
                 received_at,state,owner_id,channel)
               VALUES($1,$2,$3,$4,$5,'Synthetic unrelated text',now() + interval '1 hour',$6,$7,$8)`,
              [
                randomUUID(),
                fixture.provider,
                cedarChannel.accountId,
                cedarChannel.senderId,
                state.threadId,
                fixture.state,
                fixture.owner,
                saved.channel,
              ],
            );
          }
          const activity = { lastMessageAtMs: saved.received_at.getTime() };
          const report = await getStatus(bearer, true);
          assert.equal(report.headers['cache-control'], 'no-store');
          assert.deepEqual(report.json(), { version: 1, messages: true, activity });
          assert.deepEqual((await getStatus(bearer)).json(), { version: 1, messages: true });
          const replay = await send(message);
          assert.equal(replay.statusCode, 202, replay.body);
          assert.deepEqual(replay.json(), { messageId: receipt.messageId, turnId: saved.turn_id });
          assert.equal((await send({ ...message, text: 'Different contents' })).statusCode, 409);
          const assistantId = randomUUID();
          await pool.query(
            `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id)
           VALUES($1,$2,'assistant','Synthetic relay reply',$3,$4)`,
            [assistantId, ownerId, state.threadId, saved.turn_id],
          );
          await channels.drain();
          const delivery = (
            await pool.query(
              'SELECT state,provider_message_id,approval_delivery FROM channel_outbox WHERE message_id=$1',
              [assistantId],
            )
          ).rows[0];
          assert.deepEqual(delivery, {
            state: 'sent',
            provider_message_id: assistantId,
            approval_delivery: null,
          });
          const visible = (
            await application.app.inject({ url: '/api/state', headers: bearer })
          ).json();
          assert.ok(visible.messages.some((item: { id: string }) => item.id === assistantId));
          assert.ok(
            visible.messages.some(
              (item: { id: string; role: string }) =>
                item.id === message.messageId && item.role === 'user',
            ),
          );
          const readProgress = async () => {
            const response = await application.app.inject({ url: '/api/state', headers: bearer });
            assert.equal(response.statusCode, 200, response.body);
            return response.json().cedarProgress;
          };
          assert.equal(await readProgress(), undefined);
          const callId = randomUUID();
          await pool.query("UPDATE turns SET status='running',started_at=now() WHERE id=$1", [
            saved.turn_id,
          ]);
          await pool.query(
            `INSERT INTO turn_events(id,turn_id,type,summary,call_id,site,detail)
             VALUES($1,$2,'tool_start','web search',$3,'hidden.example','private synthetic query')`,
            [randomUUID(), saved.turn_id, callId],
          );
          const progress = { turnId: saved.turn_id, messageId: assistantId, kind: 'searchWeb' };
          assert.deepEqual(await readProgress(), [progress]);
          const progressContexts = async (
            wire: Record<string, string> = bearer,
            generated = false,
          ) => {
            const response = await application.app.inject({
              url: generated ? '/api/state?cedarGeneratedProgress=1' : '/api/state',
              headers: wire,
            });
            assert.equal(response.statusCode, 200, response.body);
            return response.json().cedarProgressContexts;
          };
          const checkContext = (type: string, name: string, generated = false) => [
            {
              turnId: saved.turn_id,
              messageId: assistantId,
              context: {
                type,
                name,
                userMessageId: message.messageId,
                ...(generated ? { generated: true } : {}),
              },
            },
          ];
          assert.equal(await progressContexts(), undefined);
          assert.deepEqual(
            await progressContexts(bearer, true),
            checkContext('search', 'private synthetic query', true),
          );
          assert.equal(await progressContexts(headers, true), undefined);
          await pool.query(
            "UPDATE turn_events SET detail='Account access token' WHERE call_id=$1",
            [callId],
          );
          assert.equal(await progressContexts(bearer, true), undefined);
          await pool.query('UPDATE messages SET text=$2 WHERE id=$1', [
            message.messageId,
            'Search Lunar Calendar using Lunar Almanac and read example.com or host.ts.net.',
          ]);
          await pool.query("UPDATE turn_events SET detail='lunar calendar' WHERE call_id=$1", [
            callId,
          ]);
          assert.deepEqual(await progressContexts(), checkContext('search', 'Lunar Calendar'));
          assert.equal(await progressContexts(headers), undefined);
          await pool.query(
            "UPDATE turn_events SET summary='fetch content',site='example.com' WHERE call_id=$1",
            [callId],
          );
          assert.deepEqual(await progressContexts(), checkContext('website', 'example.com'));
          await pool.query("UPDATE turn_events SET site='archive.org' WHERE call_id=$1", [callId]);
          assert.deepEqual(
            await progressContexts(bearer, true),
            checkContext('website', 'archive.org', true),
          );
          await pool.query("UPDATE turn_events SET site='host.ts.net' WHERE call_id=$1", [callId]);
          assert.equal(await progressContexts(bearer, true), undefined);
          await pool.query(
            "UPDATE turn_events SET summary='web search',site='hidden.example',detail='private synthetic query' WHERE call_id=$1",
            [callId],
          );
          const sourceId = (
            await pool.query('SELECT source_id FROM turns WHERE id=$1', [saved.turn_id])
          ).rows[0].source_id;
          await pool.query("UPDATE turns SET source='resume',source_id=$2 WHERE id=$1", [
            saved.turn_id,
            `task-check:${randomUUID()}:1`,
          ]);
          assert.equal(await readProgress(), undefined);
          await pool.query("UPDATE turns SET source='user',source_id=$2 WHERE id=$1", [
            saved.turn_id,
            sourceId,
          ]);
          await pool.query("UPDATE channel_outbox SET state='pending' WHERE message_id=$1", [
            assistantId,
          ]);
          assert.equal(await readProgress(), undefined);
          await pool.query("UPDATE channel_outbox SET state='sent' WHERE message_id=$1", [
            assistantId,
          ]);
          const savedChannel = (
            await pool.query('SELECT channel FROM turns WHERE id=$1', [saved.turn_id])
          ).rows[0].channel;
          await pool.query("UPDATE turns SET channel='web' WHERE id=$1", [saved.turn_id]);
          assert.equal(await readProgress(), undefined);
          await pool.query('UPDATE turns SET channel=$2 WHERE id=$1', [
            saved.turn_id,
            savedChannel,
          ]);
          await pool.query('UPDATE messages SET text=$2 WHERE id=$1', [
            assistantId,
            'Continue at https://private-nod.example/payments/synthetic.',
          ]);
          assert.equal(await readProgress(), undefined);
          await pool.query("UPDATE messages SET text='Synthetic relay reply' WHERE id=$1", [
            assistantId,
          ]);
          await pool.query(
            `INSERT INTO turn_events(id,turn_id,type,summary,call_id)
             VALUES($1,$2,'tool_complete','web search',$3),($4,$2,'step','Private synthetic step',NULL)`,
            [randomUUID(), saved.turn_id, callId, randomUUID()],
          );
          assert.deepEqual(await readProgress(), [{ ...progress, kind: 'taskStep' }]);
          const progressDetails = async (wire: Record<string, string> = bearer) => {
            const response = await application.app.inject({ url: '/api/state', headers: wire });
            assert.equal(response.statusCode, 200, response.body);
            return response.json().cedarProgressDetails;
          };
          assert.equal(await progressDetails(), undefined);
          const appCall = randomUUID();
          await pool.query(
            `INSERT INTO turn_events(id,turn_id,type,summary,call_id,site,detail)
              VALUES($1,$2,'tool_start','apps',$3,'Gmail','synthetic account detail')`,
            [randomUUID(), saved.turn_id, appCall],
          );
          const appProgress = {
            turnId: saved.turn_id,
            messageId: assistantId,
            detail: { type: 'tool', name: 'gmail' },
          };
          assert.deepEqual(await progressDetails(), [appProgress]);
          await pool.query("UPDATE turn_events SET site='Lunar Almanac' WHERE call_id=$1", [
            appCall,
          ]);
          assert.deepEqual(await progressContexts(), checkContext('connector', 'Lunar Almanac'));
          await pool.query("UPDATE turn_events SET site='Archive Service' WHERE call_id=$1", [
            appCall,
          ]);
          assert.equal(await progressContexts(), undefined);
          assert.deepEqual(
            await progressContexts(bearer, true),
            checkContext('connector', 'Archive Service', true),
          );
          await pool.query('UPDATE messages SET hidden_at=clock_timestamp() WHERE id=$1', [
            message.messageId,
          ]);
          assert.equal(await progressContexts(bearer, true), undefined);
          await pool.query('UPDATE messages SET hidden_at=NULL,text=$2 WHERE id=$1', [
            message.messageId,
            message.text,
          ]);
          assert.equal(await progressDetails(headers), undefined);
          await pool.query(
            "UPDATE turn_events SET site='Private Fixture Connector' WHERE call_id=$1",
            [appCall],
          );
          assert.deepEqual(await progressDetails(), [
            { ...appProgress, detail: { type: 'tool', name: 'connectedApp' } },
          ]);
          await pool.query("UPDATE turn_events SET site='Gmail' WHERE call_id=$1", [appCall]);
          const taskId = randomUUID();
          await pool.query(
            `INSERT INTO tasks(id,owner_id,turn_id,session_id,source_message_id,message_id,title,
              done_when,now_text,steps,step_index,applied_revision)
              VALUES($1,$2,$3,$4,$5,$6,'Prepare notes','Notes prepared','Private scratch status',$7,1,1)`,
            [
              taskId,
              ownerId,
              saved.turn_id,
              saved.session_id,
              message.messageId,
              assistantId,
              JSON.stringify(['Collect the notes', 'Vergleiche die Notizen']),
            ],
          );
          const stepProgress = {
            ...appProgress,
            detail: { type: 'step', name: 'Vergleiche die Notizen' },
          };
          assert.deepEqual(await progressDetails(), [stepProgress]);
          for (const unsafeStep of [
            'Open /vault/synthetic',
            'Enter the security code 1 2 3 4',
            'Confirm code １２３４',
            'Read digits ١ ٢ ٣',
            'Use password FixtureBlueSky',
            'Enter API key FixtureBlueSky',
            'Confirm private signing key FixtureBlueSky',
            'Enter security code 12\u034f34',
          ]) {
            await pool.query('UPDATE tasks SET steps=$2 WHERE id=$1', [
              taskId,
              JSON.stringify(['Collect the notes', unsafeStep]),
            ]);
            assert.deepEqual(await progressDetails(), [appProgress]);
          }
          await pool.query('UPDATE tasks SET steps=$2,revision=2 WHERE id=$1', [
            taskId,
            JSON.stringify(['Collect the notes', 'Vergleiche die Notizen']),
          ]);
          assert.deepEqual(await progressDetails(), [appProgress]);
          await pool.query('UPDATE tasks SET applied_revision=2 WHERE id=$1', [taskId]);
          assert.deepEqual(await progressDetails(), [stepProgress]);
          const pending = randomUUID();
          await pool.query(
            `INSERT INTO vault_payments(id,owner_id,thread_id,turn_id,origin,amount_minor,currency,
             card_id,fields,document,destinations)
             VALUES($1,$2,$3,$4,'https://payment.example.invalid',100,'USD','fixture','{}','fixture','{}')`,
            [pending, ownerId, state.threadId, saved.turn_id],
          );
          assert.equal(await progressDetails(), undefined);
          assert.equal(await readProgress(), undefined);
          await pool.query("UPDATE vault_payments SET status='cancelled' WHERE id=$1", [pending]);
          await pool.query(
            `INSERT INTO turn_events(id,turn_id,type,summary)
             VALUES($1,$2,'retry','Synthetic private provider switch')`,
            [randomUUID(), saved.turn_id],
          );
          assert.deepEqual(await progressDetails(), [
            { ...appProgress, detail: { type: 'tool', name: 'retrying' } },
          ]);
          await pool.query("UPDATE turns SET status='succeeded',finished_at=now() WHERE id=$1", [
            saved.turn_id,
          ]);
          assert.equal(await readProgress(), undefined);
          const collision = await send({ ...message, messageId: assistantId });
          assert.equal(collision.statusCode, 409);
          assert.equal(
            (
              await pool.query('SELECT 1 FROM channel_inbox WHERE source_id=$1', [
                'channel:cedar:companion:' + assistantId,
              ])
            ).rowCount,
            0,
          );

          await clearChatContext(state.threadId, randomUUID(), { acknowledge: false });
          assert.equal((await send(message)).statusCode, 409);
          assert.deepEqual((await getStatus(bearer, true)).json(), {
            version: 1,
            messages: true,
            activity,
          });
          const staleId = randomUUID();
          assert.equal((await send({ ...message, messageId: staleId })).statusCode, 409);
          assert.equal(
            (
              await pool.query('SELECT 1 FROM channel_inbox WHERE source_id=$1', [
                'channel:cedar:companion:' + staleId,
              ])
            ).rowCount,
            0,
          );
          assert.equal(
            (
              await send({
                ...(await snapshot()),
                messageId: randomUUID(),
                text: 'Continue after the clear.',
              })
            ).statusCode,
            202,
          );
        },
      );
      await t.test(
        'Cedar accepts explicit captionless files once, retains their exact bytes, and projects only a count',
        async () => {
          const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
          const snapshot = async () => {
            const state = await application.app.inject({ url: '/api/state', headers: bearer });
            assert.equal(state.statusCode, 200, state.body);
            return state.json();
          };
          const { threadId, chatClearedAt = null } = await snapshot();
          const route = cedarChannel.attachmentsPath;
          assert.equal((await application.app.inject({ url: route, headers })).statusCode, 401);
          assert.deepEqual((await application.app.inject({ url: route, headers: bearer })).json(), {
            version: 1,
            attachments: true,
          });
          const first = Buffer.from('Synthetic file.');
          const second = Buffer.from([1, 2, 3, 4]);
          const message = {
            threadId,
            chatClearedAt,
            messageId: randomUUID(),
            text: '',
            files: [
              { name: 'Fixture café.txt', mimeType: 'text/plain', size: first.length },
              { name: 'Fixture.wav', mimeType: 'audio/wav', size: second.length },
            ],
          };
          const send = (draft: object, bytes: Buffer[] = [first, second], wireHeaders = bearer) =>
            injectCedarUpload(draft, bytes, wireHeaders);
          assert.equal(
            (await send(message, [first, second], { ...bearer, authorization: '' })).statusCode,
            401,
          );
          assert.equal((await send(message, [first])).statusCode, 400);
          assert.equal(
            (await send({ ...message, text: 'My security code is 7 9 2 6.' })).statusCode,
            422,
          );
          assert.equal((await send({ ...message, text: 'Your code is 123456' })).statusCode, 422);
          const accepted = await send(message);
          assert.equal(accepted.statusCode, 202, accepted.body);
          const receipt = accepted.json();
          assert.equal(receipt.messageId, message.messageId);
          const row = (
            await pool.query(
              `SELECT m.text,m.attachments,u.explicit_new,u.session_id,u.id FROM messages m
             JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id WHERE m.id=$1`,
              [receipt.messageId],
            )
          ).rows[0];
          assert.equal(row.text, '');
          assert.equal(row.explicit_new, true);
          assert.equal(row.session_id, receipt.turnId);
          assert.deepEqual(
            row.attachments.map(({ name }: { name: string }) => name),
            message.files.map(({ name }) => name),
          );
          const stored = (
            await pool.query(
              'SELECT name, storage_path FROM artifacts WHERE id=ANY($1::uuid[]) ORDER BY name',
              [row.attachments.map(({ id }: { id: string }) => id)],
            )
          ).rows;
          assert.equal(stored.length, 2);
          assert.deepEqual(await readFile(stored[0].storage_path), first);
          assert.deepEqual(await readFile(stored[1].storage_path), second);
          assert.deepEqual((await send(message)).json(), receipt);
          assert.equal((await send(message, [first, Buffer.from([1, 2, 3, 5])])).statusCode, 409);
          assert.equal((await send({ ...message, text: 'Different caption' })).statusCode, 409);
          assert.equal((await send({ ...message, chatClearedAt: 'stale' })).statusCode, 409);
          const { files: _, ...textOnly } = message;
          assert.equal(
            (
              await application.app.inject({
                method: 'POST',
                url: cedarChannel.messagesPath,
                headers: bearer,
                payload: { ...textOnly, text: 'Text using the same UUID.' },
              })
            ).statusCode,
            409,
          );
          const state = await snapshot();
          assert.ok(
            state.cedarUploadCounts.some(
              ({ messageId, count }: { messageId: string; count: number }) =>
                messageId === message.messageId && count === 2,
            ),
          );
          assert.equal(
            (await send({ ...message, messageId: randomUUID(), text: '/clear' })).statusCode,
            202,
          );
          assert.equal((await snapshot()).chatClearedAt, chatClearedAt ?? undefined);
          const maxBytes = 50 * 1024 * 1024;
          const large = Buffer.alloc(maxBytes, 0x3c);
          const atLimit = {
            ...message,
            messageId: randomUUID(),
            files: [
              { name: 'Synthetic-limit.bin', mimeType: 'application/octet-stream', size: maxBytes },
            ],
          };
          const acceptedLarge = await send(atLimit, [large]);
          assert.equal(acceptedLarge.statusCode, 202, acceptedLarge.body);
          assert.equal(
            (
              await pool.query(
                `SELECT a.size FROM artifacts a JOIN messages m ON m.attachments->0->>'id'=a.id::text WHERE m.id=$1`,
                [atLimit.messageId],
              )
            ).rows[0].size,
            maxBytes,
          );
          const overLimit = {
            ...atLimit,
            messageId: randomUUID(),
            files: [
              ...atLimit.files,
              { name: 'One-byte.bin', mimeType: 'application/octet-stream', size: 1 },
            ],
          };
          assert.equal((await send(overLimit, [large, Buffer.from([0x3c])])).statusCode, 413);
        },
      );
      await t.test(
        'Cedar answers the exact delivered question once with choices or a written reply',
        async () => {
          const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
          const { threadId, chatClearedAt = null } = (
            await application.app.inject({
              url: '/api/state',
              headers: bearer,
            })
          ).json();
          const channels = application.channels!;
          const post = (url: string, payload: Record<string, unknown>) =>
            application.app.inject({ method: 'POST', url, headers: bearer, payload });
          const list = async () => {
            const response = await application.app.inject({
              url: cedarChannel.questionsPath,
              headers: bearer,
            });
            assert.equal(response.statusCode, 200, response.body);
            return response.json().cards as Array<Record<string, any>>;
          };
          const choices = {
            multiple: true,
            options: [
              { id: randomUUID(), label: 'First', description: 'First description' },
              { id: randomUUID(), label: 'Second' },
            ],
          };
          const { createArtifactService } = await import('../src/server/artifacts.ts');
          const artifactService = createArtifactService({
            database: pool,
            ownerId,
            localRoot: dataRoot,
          });
          const audio = await artifactService.storeArtifact(
            Buffer.from('Synthetic speech'),
            'reply.mp3',
            'audio/mpeg',
            threadId,
          );
          async function publish(
            question: string,
            answerChoices = null as typeof choices | null,
            attachments: Array<typeof audio> = [],
          ) {
            const requestId = randomUUID();
            const queued = await post(cedarChannel.messagesPath, {
              threadId,
              chatClearedAt,
              messageId: requestId,
              text: 'Ask a synthetic question.',
            });
            assert.equal(queued.statusCode, 202, queued.body);
            await channels.drain();
            const { turn_id: turnId } = (
              await pool.query('SELECT turn_id FROM channel_inbox WHERE message_id=$1', [requestId])
            ).rows[0];
            await pool.query(
              "UPDATE turns SET status='waiting',waiting_reason='question' WHERE id=$1",
              [turnId],
            );
            const messageId = randomUUID();
            await pool.query(
              `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id,answer_choices,attachments)
               VALUES($1,$2,'assistant',$3,$4,$5,$6,$7)`,
              [
                messageId,
                ownerId,
                question,
                threadId,
                turnId,
                answerChoices,
                JSON.stringify(attachments),
              ],
            );
            await channels.drain();
            return { messageId, turnId };
          }

          assert.equal(
            (await application.app.inject({ url: cedarChannel.questionsPath, headers })).statusCode,
            401,
          );
          const privateQuestion = await publish(
            'Continue at https://nod.example.test/payments/private-fixture?',
          );
          assert.ok(!(await list()).some((card) => card.messageId === privateQuestion.messageId));

          const unmarked = await publish('Which attachment should Nod use?', null, [audio]);
          assert.ok(!(await list()).some((card) => card.messageId === unmarked.messageId));
          const original = await publish('Which items should Nod include?', choices, [
            { ...audio, source: 'spoken-question' },
          ]);
          const offered = (await list()).find((card) => card.messageId === original.messageId)!;
          assert.ok(offered);
          assert.equal(offered.question, 'Which items should Nod include?');
          assert.deepEqual(offered.choices, choices);
          const { messageId, digest } = offered;
          await pool.query(
            "UPDATE channel_outbox SET attachment_delivery='{}' WHERE message_id=$1",
            [messageId],
          );
          assert.ok(!(await list()).some((card) => card.messageId === messageId));
          await pool.query(
            'UPDATE channel_outbox SET attachment_delivery=ARRAY[$2::uuid] WHERE message_id=$1',
            [messageId, audio.id],
          );
          const answer = {
            messageId,
            threadId,
            chatClearedAt,
            digest,
            answer: {
              choiceIds: choices.options.map(({ id }) => id.toUpperCase()),
            },
          };
          assert.equal(
            (await post(cedarChannel.answersPath, { ...answer, chatClearedAt: 'stale' }))
              .statusCode,
            409,
          );
          assert.equal(
            (
              await post(cedarChannel.answersPath, {
                ...answer,
                answer: { choiceIds: [randomUUID()] },
              })
            ).statusCode,
            409,
          );
          await pool.query('UPDATE messages SET text=$2 WHERE id=$1', [
            messageId,
            'A different question',
          ]);
          assert.equal((await post(cedarChannel.answersPath, answer)).statusCode, 409);
          await pool.query('UPDATE messages SET text=$2 WHERE id=$1', [
            messageId,
            offered.question,
          ]);
          const race = await Promise.all([
            post(cedarChannel.answersPath, answer),
            post(cedarChannel.answersPath, answer),
          ]);
          assert.deepEqual(
            race.map((response) => response.statusCode).sort(),
            [200, 409],
            race.map((response) => response.body).join(' '),
          );
          assert.ok(!(await list()).some((card) => card.messageId === messageId));

          const plain = await publish('What year should Nod use?');
          const plainCard = (await list()).find((card) => card.messageId === plain.messageId)!;
          assert.ok(plainCard);
          const reply = {
            messageId: plain.messageId,
            threadId,
            chatClearedAt,
            digest: plainCard.digest,
          };
          assert.equal(
            (
              await post(cedarChannel.answersPath, {
                ...reply,
                answer: { text: 'security code: 1234' },
              })
            ).statusCode,
            422,
          );
          const paymentId = randomUUID();
          await pool.query(
            "UPDATE turns SET channel='web',status='running',waiting_reason=NULL WHERE id=$1",
            [privateQuestion.turnId],
          );
          await pool.query(
            `INSERT INTO vault_payments(id,owner_id,thread_id,turn_id,origin,amount_minor,currency,
             card_id,fields,document,destinations)
             VALUES($1,$2,$3,$4,'https://payment.example.invalid',100,'USD','fixture','{}','fixture','{}')`,
            [paymentId, ownerId, threadId, privateQuestion.turnId],
          );
          const numericPrompt = 'Use number 4728';
          const sendNumber = (messageId: string) =>
            post(cedarChannel.messagesPath, {
              messageId,
              threadId,
              chatClearedAt,
              text: numericPrompt,
            });
          const expectHeld = async () => {
            const id = randomUUID();
            const response = await sendNumber(id);
            assert.equal(response.statusCode, 409, response.body);
            assert.doesNotMatch(response.body, /4728/u);
            const inbox = await pool.query(
              'SELECT text,turn_id FROM channel_inbox WHERE source_id=$1',
              [`channel:cedar:companion:${id}`],
            );
            assert.deepEqual(inbox.rows, [{ text: '', turn_id: null }]);
            assert.equal(
              (await pool.query('SELECT 1 FROM messages WHERE id=$1', [id])).rowCount,
              0,
            );
          };
          await expectHeld();
          const numberAnswer = { ...reply, answer: { text: '2027' } };
          const running = await post(cedarChannel.answersPath, numberAnswer);
          assert.equal(running.statusCode, 422, running.body);
          assert.doesNotMatch(running.body, /2027/u);
          await pool.query(
            "UPDATE turns SET status='waiting',waiting_reason='credentials' WHERE id=$1",
            [privateQuestion.turnId],
          );
          await expectHeld();
          const waiting = await post(cedarChannel.answersPath, numberAnswer);
          assert.equal(waiting.statusCode, 422, waiting.body);
          assert.doesNotMatch(waiting.body, /2027/u);
          assert.ok((await list()).some((card) => card.messageId === plain.messageId));
          assert.equal(
            (
              await pool.query('SELECT 1 FROM channel_inbox WHERE source_id=$1', [
                `cedar-question:${plain.messageId}`,
              ])
            ).rowCount,
            0,
          );
          await pool.query("UPDATE vault_payments SET status='cancelled' WHERE id=$1", [paymentId]);
          const allowed = randomUUID();
          assert.equal((await sendNumber(allowed)).statusCode, 202);
          await channels.drain();
          assert.equal(
            (await pool.query('SELECT text FROM messages WHERE id=$1', [allowed])).rows[0]?.text,
            numericPrompt,
          );
          const written = await post(cedarChannel.answersPath, numberAnswer);
          assert.equal(written.statusCode, 200, written.body);
          const recorded = (
            await pool.query(
              `SELECT m.reply_to_message_id,m.text,u.parent_turn_id,m.question_answer
           FROM messages m JOIN turns u ON u.id=m.turn_id
           WHERE m.owner_id=$1 AND m.role='user' AND m.reply_to_message_id=ANY($2::uuid[])
           ORDER BY m.created_at`,
              [ownerId, [original.messageId, plain.messageId]],
            )
          ).rows;
          assert.deepEqual(recorded, [
            {
              reply_to_message_id: original.messageId,
              text: 'First: First description\nSecond',
              parent_turn_id: original.turnId,
              question_answer: { choiceIds: choices.options.map(({ id }) => id) },
            },
            {
              reply_to_message_id: plain.messageId,
              text: '2027',
              parent_turn_id: plain.turnId,
              question_answer: null,
            },
          ]);

          const emoji = await publish('Is the summary useful?');
          await pool.query('UPDATE turns SET session_id=thread_id,explicit_new=false WHERE id=$1', [
            emoji.turnId,
          ]);
          const emojiCard = (await list()).find((card) => card.messageId === emoji.messageId)!;
          assert.ok(emojiCard);
          const emojiAnswer = {
            messageId: emoji.messageId,
            threadId,
            chatClearedAt,
            digest: emojiCard.digest,
            answer: { text: '👍' },
          };
          const emojiRace = await Promise.all([
            post(cedarChannel.answersPath, emojiAnswer),
            post(cedarChannel.answersPath, { ...emojiAnswer, answer: { text: '👎' } }),
          ]);
          assert.deepEqual(emojiRace.map(({ statusCode }) => statusCode).sort(), [200, 409]);
          const [{ id: reactionReplyId, text: savedReaction }] = (
            await pool.query(
              "SELECT id,text FROM messages WHERE owner_id=$1 AND role='user' AND reply_to_message_id=$2",
              [ownerId, emoji.messageId],
            )
          ).rows;
          assert.equal(savedReaction, emojiRace[0]!.statusCode === 200 ? '👍' : '👎');
          const snapshot = (
            await application.app.inject({ url: '/api/state', headers: bearer })
          ).json();
          assert.equal(
            snapshot.messages.find((item: { id: string }) => item.id === emoji.messageId)?.reaction,
            savedReaction,
          );
          assert.ok(!snapshot.messages.some((item: { id: string }) => item.id === reactionReplyId));
          assert.ok(!(await list()).some((card) => card.messageId === emoji.messageId));
          assert.equal(
            (
              await post(cedarChannel.answersPath, {
                ...emojiAnswer,
                answer: { text: 'Looks useful.' },
              })
            ).statusCode,
            409,
          );
          const words = await recentOwnerWords(pool, ownerId, threadId, [reactionReplyId]);
          assert.equal(
            words.words.userMessages.find((item) => item.id === reactionReplyId)?.canAuthorize,
            false,
          );
        },
      );
      await t.test(
        'Cedar decisions bind exact plaintext draft and send cards and record them once',
        async () => {
          const channels = application.channels!;
          const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
          const { threadId, chatClearedAt = null } = (
            await application.app.inject({ url: '/api/state', headers: bearer })
          ).json();
          const connectionId = randomUUID();
          const identity = 'owner@example.test';
          const binding = JSON.stringify(['synthetic-gmail-account', 'fixture', null, 0]);
          integrationsConfigured = true;
          await pool.query(
            `INSERT INTO app_connections(id,owner_id,slug,account_id,provider_id,account_email)
           VALUES($1,$2,'gmail','synthetic-gmail-account','fixture',$3)`,
            [connectionId, ownerId, identity],
          );
          const list = (wire: Record<string, string> = bearer) =>
            application.app.inject({ url: cedarChannel.approvalsPath, headers: wire });
          const vote = (payload: Record<string, unknown>) =>
            application.app.inject({
              method: 'POST',
              url: cedarChannel.decisionsPath,
              headers: bearer,
              payload,
            });
          const args = {
            connectionId,
            recipient_email: 'recipient@example.test',
            extra_recipients: ['other@example.test'],
            subject: 'Synthetic update',
            body: 'First line.\nSecond line.',
          };
          const publish = async (action: string, input: object, details?: object) => {
            const requestId = randomUUID();
            const queued = await application.app.inject({
              method: 'POST',
              url: cedarChannel.messagesPath,
              headers: bearer,
              payload: {
                threadId,
                chatClearedAt,
                messageId: requestId,
                text: 'Prepare a synthetic action.',
              },
            });
            assert.equal(queued.statusCode, 202, queued.body);
            await channels.drain();
            const turn = (
              await pool.query('SELECT turn_id FROM channel_inbox WHERE message_id=$1', [requestId])
            ).rows[0].turn_id;
            await pool.query(
              "UPDATE turns SET status='waiting',waiting_reason='approval' WHERE id=$1",
              [turn],
            );
            const messageId = randomUUID();
            const approvalId = randomUUID();
            await pool.query(
              `INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id)
             VALUES($1,$2,'assistant',$5,$3,$4)`,
              [
                messageId,
                ownerId,
                threadId,
                turn,
                action === 'GMAIL_SEND_EMAIL'
                  ? 'Send the synthetic email?'
                  : 'Save the synthetic draft?',
              ],
            );
            await pool.query(
              `INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,source_message_id,confirmation_message_id,details)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [
                approvalId,
                ownerId,
                threadId,
                turn,
                action,
                input,
                requestId,
                messageId,
                details ?? null,
              ],
            );
            await channels.drain();
            return { approvalId, messageId, turnId: turn };
          };
          try {
            const details = {
              account: { identity },
              verifiedBinding: binding,
              privateFixture: 'Never echo this',
            };
            await publish('GMAIL_CREATE_EMAIL_DRAFT', { ...args, is_html: true }, details);
            await publish(
              'GMAIL_CREATE_EMAIL_DRAFT',
              { ...args, attachment: 'private.txt' },
              details,
            );
            for (const input of [
              { ...args, subject: 'Confirm at https://nod.example.test/payments/private-fixture' },
              {
                ...args,
                body: 'Continue at https://nod.example.test/credential-requests/synthetic',
              },
              { ...args, body: 'password: clearly-synthetic-fixture' },
              { ...args, subject: 'Quarterly report\u202E.pdf' },
              { ...args, body: 'Check item \u2067footnote\u2069.' },
            ]) {
              await publish('GMAIL_CREATE_EMAIL_DRAFT', input, details);
            }
            await publish('GMAIL_CREATE_EMAIL_DRAFT', args);
            await publish('NOD_vault_allow', { fixture: true }, details);
            const { approvalId, messageId, turnId } = await publish(
              'GMAIL_CREATE_EMAIL_DRAFT',
              args,
              details,
            );
            await publish('GMAIL_SEND_EMAIL', { ...args, bcc: ['hidden@example.test'] }, details);
            const sendCard = await publish('GMAIL_SEND_EMAIL', args, details);
            assert.equal((await list(headers)).statusCode, 401);
            assert.equal(
              (await list({ ...headers, authorization: 'Bearer invalid' })).statusCode,
              401,
            );
            const response = await list();
            assert.equal(response.statusCode, 200, response.body);
            const { cards } = response.json();
            assert.equal(cards.length, 1);
            const [{ digest, ...shown }] = cards;
            assert.deepEqual(shown, {
              messageId,
              approvalId,
              threadId,
              chatClearedAt,
              kind: 'gmailDraft',
              account: identity,
              recipients: [args.recipient_email, ...args.extra_recipients],
              subject: args.subject,
              body: args.body,
            });
            const expanded = async () =>
              (
                await application.app.inject({
                  url: cedarChannel.approvalsPath + '?include=send',
                  headers: bearer,
                })
              ).json().cards;
            const [sendApproval] = (await expanded()).filter(
              (card: { kind: string }) => card.kind === 'gmailSend',
            );
            assert.ok(sendApproval);
            assert.equal((await expanded()).length, 2);
            assert.equal(sendApproval.approvalId, sendCard.approvalId);
            assert.equal(sendApproval.body, args.body);
            const decision = {
              messageId,
              approvalId,
              threadId,
              chatClearedAt,
              digest,
              approved: true,
            };
            const settlementKey = { messageId, approvalId, threadId, chatClearedAt, digest };
            const settle = (payload: Record<string, unknown>, auth = bearer) =>
              application.app.inject({
                method: 'POST',
                url: cedarChannel.settlementPath,
                headers: auth,
                payload,
              });
            assert.equal((await settle(settlementKey)).statusCode, 409);
            await pool.query("UPDATE approvals SET status='expired' WHERE id=$1", [approvalId]);
            assert.deepEqual((await settle(settlementKey)).json(), { status: 'expired' });
            for (const mismatched of [
              { digest: '0'.repeat(64) },
              { messageId: sendCard.messageId },
              { approvalId: sendCard.approvalId },
              { chatClearedAt: 'old' },
              { threadId: randomUUID() },
            ])
              assert.equal((await settle({ ...settlementKey, ...mismatched })).statusCode, 409);
            assert.equal((await settle({ ...settlementKey, approved: true })).statusCode, 400);
            await pool.query("UPDATE approvals SET status='pending' WHERE id=$1", [approvalId]);
            const receiptHistory = async (wire: Record<string, string> = bearer) => {
              const response = await application.app.inject({ url: '/api/state', headers: wire });
              assert.equal(response.statusCode, 200, response.body);
              return (response.json().cedarApprovalDecisions ?? []) as Array<{
                messageId: string;
                decision: string;
              }>;
            };
            const reaction = async (id: string) =>
              (
                await pool.query('SELECT reaction FROM messages WHERE id=$1 AND owner_id=$2', [
                  id,
                  ownerId,
                ])
              ).rows[0].reaction;
            assert.equal((await vote({ ...decision, digest: '0'.repeat(64) })).statusCode, 409);
            assert.equal((await vote({ ...decision, approvalId: randomUUID() })).statusCode, 409);
            assert.equal(await reaction(messageId), null);
            const feedback = await application.app.inject({
              method: 'POST',
              url: cedarChannel.commandsPath,
              headers: bearer,
              payload: {
                requestId: randomUUID(),
                threadId,
                chatClearedAt,
                command: 'react',
                target: messageId,
                reaction: '👎',
              },
            });
            assert.equal(feedback.statusCode, 200, feedback.body);
            assert.equal(await reaction(messageId), '👎');
            assert.deepEqual(await receiptHistory(), []);
            assert.equal(
              (await pool.query('SELECT status FROM approvals WHERE id=$1', [approvalId])).rows[0]
                .status,
              'pending',
            );
            assert.equal(
              (await vote({ ...decision, chatClearedAt: 'another clear marker' })).statusCode,
              409,
            );
            await pool.query('UPDATE app_connections SET watch_revision=1 WHERE id=$1', [
              connectionId,
            ]);
            assert.deepEqual((await list()).json(), { cards: [] });
            assert.equal((await vote(decision)).statusCode, 409);
            await pool.query('UPDATE app_connections SET watch_revision=0 WHERE id=$1', [
              connectionId,
            ]);
            const decisions = await Promise.all([vote(decision), vote(decision)]);
            assert.deepEqual(decisions.map((result) => result.statusCode).sort(), [200, 409]);
            assert.deepEqual(decisions.find((result) => result.statusCode === 200)?.json(), {
              recorded: true,
            });
            assert.deepEqual((await list()).json(), { cards: [] });
            assert.equal(await reaction(messageId), '👍');
            assert.equal(await reaction(sendCard.messageId), null);
            assert.deepEqual(await receiptHistory(), [{ messageId, decision: 'approved' }]);
            assert.deepEqual(await receiptHistory(headers), []);
            assert.deepEqual((await settle(settlementKey)).json(), { status: 'answered' });
            const recorded = (
              await pool.query(
                `SELECT a.status,u.parent_turn_id,u.source,m.approval_answer
               FROM approvals a JOIN turns u ON u.id=a.execution_turn_id AND u.owner_id=a.owner_id
               JOIN messages m ON m.id=u.message_id AND m.owner_id=u.owner_id WHERE a.id=$1`,
                [approvalId],
              )
            ).rows[0];
            assert.deepEqual(recorded, {
              status: 'confirmed',
              parent_turn_id: turnId,
              source: 'resume',
              approval_answer: true,
            });
            const sendDecision = {
              ...decision,
              approvalId: sendApproval.approvalId,
              messageId: sendApproval.messageId,
              digest: sendApproval.digest,
            };
            assert.equal((await vote({ ...sendDecision, digest })).statusCode, 409);
            assert.equal((await vote(sendDecision)).statusCode, 200);
            assert.equal((await vote(sendDecision)).statusCode, 409);
            assert.equal(
              (await pool.query('SELECT status FROM approvals WHERE id=$1', [sendCard.approvalId]))
                .rows[0].status,
              'confirmed',
            );
            const rejected = await publish('GMAIL_CREATE_EMAIL_DRAFT', args, details);
            const [declineCard] = (await list()).json().cards;
            assert.equal(declineCard.approvalId, rejected.approvalId);
            const decline = await vote({
              ...decision,
              approvalId: declineCard.approvalId,
              messageId: declineCard.messageId,
              digest: declineCard.digest,
              approved: false,
            });
            assert.equal(decline.statusCode, 200, decline.body);
            assert.equal(await reaction(declineCard.messageId), '👎');
            const removed = await application.app.inject({
              method: 'POST',
              url: cedarChannel.commandsPath,
              headers: bearer,
              payload: {
                requestId: randomUUID(),
                threadId,
                chatClearedAt,
                command: 'react',
                target: declineCard.messageId,
                reaction: null,
              },
            });
            assert.equal(removed.statusCode, 200, removed.body);
            assert.equal(await reaction(declineCard.messageId), null);
            const history = await receiptHistory();
            assert.equal(history.length, 3);
            assert.ok(
              history.some(
                (receipt) =>
                  receipt.messageId === declineCard.messageId && receipt.decision === 'declined',
              ),
            );
            await pool.query(
              "UPDATE turns SET channel='web' FROM approvals a WHERE turns.id=a.execution_turn_id AND a.id=$1",
              [sendCard.approvalId],
            );
            const foreignStatus = await settle({
              ...settlementKey,
              messageId: sendCard.messageId,
              approvalId: sendCard.approvalId,
              digest: sendApproval.digest,
            });
            assert.deepEqual(foreignStatus.json(), { status: 'answered' });
            const foreign = await receiptHistory();
            assert.ok(!foreign.some((receipt) => receipt.messageId === sendCard.messageId));
            assert.equal(
              (await pool.query('SELECT status FROM approvals WHERE id=$1', [rejected.approvalId]))
                .rows[0].status,
              'declined',
            );
          } finally {
            await pool.query('DELETE FROM app_connections WHERE id=$1 AND owner_id=$2', [
              connectionId,
              ownerId,
            ]);
            integrationsConfigured = false;
          }
        },
      );
      await t.test('Cedar task commands are typed, scoped, and recorded once', async () => {
        const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
        const { threadId, chatClearedAt = null } = (
          await application.app.inject({
            url: '/api/state',
            headers: bearer,
          })
        ).json();
        const post = (payload: Record<string, unknown>) =>
          application.app.inject({
            method: 'POST',
            url: cedarChannel.commandsPath,
            headers: bearer,
            payload,
          });
        const capability = await application.app.inject({
          url: cedarChannel.commandsPath,
          headers: bearer,
        });
        assert.deepEqual(capability.json(), { available: true });
        const command = { requestId: randomUUID(), threadId, chatClearedAt, command: 'tasks' };
        const list = await post(command);
        assert.equal(list.statusCode, 200, list.body);
        await application.channels!.drain();
        assert.ok(
          (
            await pool.query(
              `SELECT 1 FROM channel_outbox o JOIN messages m ON m.id=o.message_id
           WHERE o.source_id=$1 AND o.state='sent' AND m.text<>''`,
              [`cedar-command:${command.requestId}`],
            )
          ).rowCount,
        );
        assert.equal((await post(command)).statusCode, 200);
        assert.equal((await post({ ...command, command: 'stop' })).statusCode, 409);
        assert.equal(
          (
            await post({
              ...command,
              requestId: randomUUID(),
              command: 'stop',
              target: randomUUID(),
            })
          ).statusCode,
          409,
        );
        assert.equal(
          (await post({ ...command, requestId: randomUUID(), chatClearedAt: 'old' })).statusCode,
          409,
        );
        const shown = (
          await pool.query(
            `SELECT m.id FROM messages m JOIN channel_outbox o ON o.message_id=m.id
           JOIN channel_inbox i ON i.source_id=o.source_id
           JOIN threads th ON th.id=m.thread_id AND th.owner_id=m.owner_id
           WHERE m.thread_id=$1 AND m.owner_id=$2 AND m.role='assistant' AND m.hidden_at IS NULL
             AND m.created_at>=COALESCE(th.chat_cleared_at,'-infinity')
             AND i.provider='cedar' AND o.state='sent' AND o.provider_message_ids=ARRAY[m.id::text]
             AND NOT EXISTS (SELECT 1 FROM approvals ap WHERE ap.owner_id=m.owner_id AND ap.confirmation_message_id=m.id)
           ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,
            [threadId, ownerId],
          )
        ).rows[0];
        assert.ok(shown);
        const quote = {
          threadId,
          chatClearedAt,
          messageId: randomUUID(),
          replyToMessageId: shown.id.toUpperCase(),
          text: 'yes',
        };
        const send = (payload: Record<string, unknown>) =>
          application.app.inject({
            method: 'POST',
            url: cedarChannel.messagesPath,
            headers: bearer,
            payload,
          });
        const quoted = await send(quote);
        assert.equal(quoted.statusCode, 202, quoted.body);
        await application.channels!.drain();
        const submitted = (
          await pool.query(
            `SELECT m.reply_to_message_id,u.parent_turn_id,u.explicit_new FROM messages m
           JOIN turns u ON u.id=m.turn_id WHERE m.id=$1`,
            [quote.messageId],
          )
        ).rows[0];
        assert.deepEqual(submitted, {
          reply_to_message_id: shown.id,
          parent_turn_id: null,
          explicit_new: true,
        });
        const context = await recentOwnerWords(
          pool,
          ownerId,
          threadId,
          [quote.messageId],
          null,
          true,
        );
        const quoteIndex = context.words.userMessages.findIndex(({ id }) => id === quote.messageId);
        assert.ok(context.words.userMessages[quoteIndex]?.replyTo);
        assert.equal(context.words.userMessages[quoteIndex]?.canAuthorize, false);
        assert.equal(
          trustBasis({ run: true, source: `message:${quoteIndex}` }, context.words),
          undefined,
        );
        assert.deepEqual(context.evidence(quote.messageId).messages, []);
        const draftId = randomUUID();
        const bugMessageId = randomUUID();
        const bugSummary = 'Opening the synthetic task list returns an error.';
        await pool.query(
          'INSERT INTO feedback_drafts(id,owner_id,thread_id,summary) VALUES($1,$2,$3,$4)',
          [draftId, ownerId, threadId, bugSummary],
        );
        await pool.query(
          `INSERT INTO messages (id,owner_id,role,text,thread_id,turn_id,presentation)
           SELECT $1,$2,'assistant','',$3,id,jsonb_build_object(
             'version',1,'title','Bug report for the Nod team','sources','[]'::jsonb,
             'type','bug-report','draftId',$5::text,'summary',$6::text)
           FROM turns WHERE message_id=$4`,
          [bugMessageId, ownerId, threadId, quote.messageId, draftId, bugSummary],
        );
        await application.channels!.drain();
        const bugReports = async () => {
          const response = await application.app.inject({
            url: cedarChannel.bugReportsPath,
            headers: bearer,
          });
          assert.equal(response.statusCode, 200, response.body);
          return response.json().cards as Array<{
            messageId: string;
            digest: string;
            summary: string;
            recipient: string;
            status: string;
          }>;
        };
        assert.equal(
          (await application.app.inject({ url: cedarChannel.bugReportsPath, headers })).statusCode,
          401,
        );
        const bug = (await bugReports()).find((card) => card.messageId === bugMessageId);
        assert.ok(bug);
        assert.equal(bug.status, 'ready');
        assert.equal(bug.summary, bugSummary);
        assert.equal(bug.recipient, 'feedback.example.test');
        const sendBug = (payload: object) =>
          application.app.inject({
            method: 'POST',
            url: cedarChannel.bugReportsPath,
            headers: bearer,
            payload,
          });
        const bugDecision = {
          messageId: bugMessageId,
          threadId,
          chatClearedAt,
          digest: bug.digest,
        };
        assert.equal(
          (await sendBug({ ...bugDecision, summary: 'Different summary' })).statusCode,
          400,
        );
        assert.equal((await sendBug({ ...bugDecision, digest: '0'.repeat(64) })).statusCode, 409);
        assert.equal(feedbackSends.length, 0);
        const sentBug = await sendBug(bugDecision);
        assert.equal(sentBug.statusCode, 200, sentBug.body);
        assert.deepEqual(sentBug.json(), { status: 'sent' });
        assert.equal((await sendBug(bugDecision)).statusCode, 409);
        assert.equal(feedbackSends.length, 1);
        assert.equal(feedbackSends[0]!.feedback, bugSummary);
        assert.equal(feedbackSends[0]!.report, undefined);
        assert.equal(feedbackSends[0]!.platform, null);
        assert.equal(feedbackSends[0]!.appVersion, null);
        assert.equal(feedbackSends[0]!.appRelease, null);
        assert.deepEqual(feedbackSends[0]!.attachments, []);
        assert.equal(
          (await bugReports()).find((card) => card.messageId === bugMessageId)?.status,
          'sent',
        );
        const taskId = randomUUID();
        const taskMessageId = randomUUID();
        await pool.query(
          `INSERT INTO messages (id,owner_id,role,text,thread_id,turn_id)
           SELECT $1,$2,'assistant','Fixture task started',$3,id FROM turns WHERE message_id=$4`,
          [taskMessageId, ownerId, threadId, quote.messageId],
        );
        await pool.query(
          `INSERT INTO tasks (id,owner_id,turn_id,session_id,message_id,title,done_when,now_text,steps,step_index)
           SELECT $1,$2,id,$1,$3,'Fixture task','Compare the saved options','Checking results',$5,1
           FROM turns WHERE message_id=$4`,
          [
            taskId,
            ownerId,
            taskMessageId,
            quote.messageId,
            JSON.stringify([
              'Collect sources',
              'Continue at https://nod.example.invalid/payments/fixture',
            ]),
          ],
        );
        await application.channels!.drain();
        const taskRevision = async () =>
          (
            await pool.query(
              'SELECT turn_id,revision,state FROM tasks WHERE id=$1 AND owner_id=$2',
              [taskId, ownerId],
            )
          ).rows[0];
        const taskBeforeQuote = await taskRevision();
        const taskQuote = { ...quote, messageId: randomUUID(), replyToMessageId: taskMessageId };
        const taskQuoted = await send(taskQuote);
        assert.equal(taskQuoted.statusCode, 202, taskQuoted.body);
        await application.channels!.drain();
        assert.deepEqual(await taskRevision(), taskBeforeQuote);
        assert.deepEqual(
          (
            await pool.query(
              `SELECT u.explicit_new,u.task_id,m.reply_to_message_id
               FROM turns u JOIN messages m ON m.id=u.message_id AND m.owner_id=u.owner_id
               WHERE m.id=$1 AND m.owner_id=$2`,
              [taskQuote.messageId, ownerId],
            )
          ).rows[0],
          { explicit_new: true, task_id: null, reply_to_message_id: taskMessageId },
        );
        const { submitUserMessage } = await import('../src/server/thread.ts');
        await submitUserMessage(
          'Quote the task in a separate request.',
          [],
          { threadId, explicitNew: true, replyToMessageId: taskMessageId },
          undefined,
          async () => {
            assert.fail('An explicit new turn must not resolve its quote as a task reply.');
          },
        );
        const taskStatus = {
          ...command,
          requestId: randomUUID(),
          command: 'status',
          target: taskMessageId,
        };
        const statusReply = await post(taskStatus);
        assert.equal(statusReply.statusCode, 200, statusReply.body);
        const [reportReply] = (
          await pool.query<{ id: string; text: string; reply_to_message_id: string }>(
            `SELECT m.id,m.text,m.reply_to_message_id FROM messages m JOIN channel_outbox o ON o.message_id=m.id
             WHERE o.source_id=$1`,
            [`cedar-command:${taskStatus.requestId}`],
          )
        ).rows;
        assert.equal(reportReply?.reply_to_message_id, taskMessageId);
        assert.match(reportReply!.text, /Compare the saved options/u);
        assert.match(reportReply!.text, /\[x\] Collect sources/u);
        assert.match(reportReply!.text, /\[ \] Continue/u);
        assert.doesNotMatch(reportReply!.text, /nod\.example\.invalid/u);
        await application.channels!.drain();
        const taskTargets = (
          await application.app.inject({ url: '/api/state', headers: bearer })
        ).json().cedarTaskReplies;
        assert.ok(
          taskTargets.some(
            (target: { messageId: string; taskId: string }) =>
              target.messageId === taskMessageId && target.taskId === taskId,
          ),
        );
        assert.ok(
          taskTargets.some(
            (target: { messageId: string; taskId: string }) =>
              target.messageId === reportReply!.id && target.taskId === taskId,
          ),
        );
        const taskReply = {
          ...taskQuote,
          messageId: randomUUID(),
          replyToMessageId: reportReply!.id,
          taskReplyId: taskId,
          text: 'Use the second source for this comparison.',
        };
        assert.equal((await send({ ...taskReply, replyToMessageId: undefined })).statusCode, 400);
        assert.equal(
          (await send({ ...taskReply, messageId: randomUUID(), taskReplyId: randomUUID() }))
            .statusCode,
          409,
        );
        assert.equal(
          (await send({ ...taskReply, messageId: randomUUID(), replyToMessageId: shown.id }))
            .statusCode,
          409,
        );
        assert.equal(
          (await send({ ...taskReply, messageId: randomUUID(), chatClearedAt: 'stale' }))
            .statusCode,
          409,
        );
        await pool.query(
          "UPDATE channel_outbox SET provider_message_ids='{}' WHERE message_id=$1",
          [reportReply!.id],
        );
        assert.equal((await send({ ...taskReply, messageId: randomUUID() })).statusCode, 409);
        await pool.query(
          'UPDATE channel_outbox SET provider_message_ids=ARRAY[message_id::text] WHERE message_id=$1',
          [reportReply!.id],
        );
        await pool.query("UPDATE tasks SET state='done',closed_at=now() WHERE id=$1", [taskId]);
        const continued = await send(taskReply);
        assert.equal(continued.statusCode, 202, continued.body);
        const taskTurnId = continued.json().turnId;
        assert.ok(taskTurnId);
        assert.deepEqual(await taskRevision(), {
          turn_id: taskTurnId,
          revision: taskBeforeQuote.revision + 1,
          state: 'open',
        });
        assert.deepEqual((await send(taskReply)).json(), continued.json());
        assert.equal((await send({ ...taskReply, taskReplyId: undefined })).statusCode, 409);
        const continuedRow = (
          await pool.query(
            `SELECT u.session_id,u.parent_turn_id,u.task_id,u.explicit_new,m.reply_to_message_id FROM turns u
           JOIN messages m ON m.id=u.message_id AND m.owner_id=u.owner_id WHERE u.id=$1`,
            [taskTurnId],
          )
        ).rows[0];
        assert.deepEqual(continuedRow, {
          session_id: taskId,
          parent_turn_id: taskBeforeQuote.turn_id,
          task_id: taskId,
          explicit_new: true,
          reply_to_message_id: reportReply!.id,
        });
        const continuedContext = await recentOwnerWords(
          pool,
          ownerId,
          threadId,
          [taskReply.messageId],
          taskId,
          true,
        );
        assert.equal(
          continuedContext.words.userMessages.find(({ id }) => id === taskReply.messageId)
            ?.canAuthorize,
          false,
        );
        const runningTask = randomUUID();
        await pool.query(
          `INSERT INTO turns(id,owner_id,thread_id,channel,session_id,task_id,source,status,prompt)
           SELECT $1,owner_id,thread_id,channel,session_id,task_id,'task','running','Synthetic running work' FROM turns WHERE id=$2`,
          [runningTask, taskTurnId],
        );
        await pool.query('UPDATE messages SET turn_id=$2 WHERE id=$1', [
          taskReply.messageId,
          runningTask,
        ]);
        const foldedContext = await recentOwnerWords(
          pool,
          ownerId,
          threadId,
          [taskReply.messageId],
          taskId,
          true,
        );
        const foldedIndex = foldedContext.words.userMessages.findIndex(
          ({ id }) => id === taskReply.messageId,
        );
        assert.ok(foldedContext.words.userMessages[foldedIndex]?.replyTo);
        assert.equal(foldedContext.words.userMessages[foldedIndex]?.canAuthorize, false);
        assert.equal(
          trustBasis({ run: true, source: `message:${foldedIndex}` }, foldedContext.words),
          undefined,
        );
        await pool.query("UPDATE turns SET status='succeeded',finished_at=now() WHERE id=$1", [
          runningTask,
        ]);
        await pool.query(
          "UPDATE turns SET status='waiting',waiting_reason='credentials' WHERE id=$1",
          [taskTurnId],
        );
        const blockedReply = { ...taskReply, messageId: randomUUID() };
        assert.equal((await send(blockedReply)).statusCode, 409);
        assert.equal(
          (await pool.query('SELECT status FROM turns WHERE id=$1', [taskTurnId])).rows[0].status,
          'waiting',
        );
        assert.deepEqual(await taskRevision(), {
          turn_id: taskTurnId,
          revision: taskBeforeQuote.revision + 1,
          state: 'open',
        });
        assert.equal(
          (await pool.query('SELECT 1 FROM messages WHERE id=$1', [blockedReply.messageId]))
            .rowCount,
          0,
        );
        await pool.query(
          "UPDATE turns SET status='succeeded',waiting_reason=NULL,finished_at=now() WHERE id=$1",
          [taskTurnId],
        );
        const approvalId = randomUUID();
        await pool.query("UPDATE turns SET status='running',finished_at=NULL WHERE id=$1", [
          taskTurnId,
        ]);
        const deferred = await send({
          ...taskReply,
          messageId: randomUUID(),
          text: 'Compare the third source too.',
        });
        assert.equal(deferred.statusCode, 202, deferred.body);
        assert.deepEqual(await taskRevision(), {
          turn_id: taskTurnId,
          revision: taskBeforeQuote.revision + 1,
          state: 'open',
        });
        assert.deepEqual(
          (
            await pool.query('SELECT task_revision,status FROM turns WHERE id=$1', [
              deferred.json().turnId,
            ])
          ).rows[0],
          { task_revision: 0, status: 'queued' },
        );
        await pool.query(
          "INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args) VALUES($1,$2,$3,$4,'fixture_action','{}')",
          [approvalId, ownerId, threadId, taskTurnId],
        );
        assert.equal(
          (await send({ ...taskReply, messageId: randomUUID(), text: 'yes' })).statusCode,
          409,
        );
        assert.equal(
          (await pool.query('SELECT status FROM approvals WHERE id=$1', [approvalId])).rows[0]
            .status,
          'pending',
        );
        const lateApproval = randomUUID();
        const lateConfirmation = randomUUID();
        await pool.query(
          "INSERT INTO messages(id,owner_id,role,text,thread_id,turn_id) VALUES($1,$2,'assistant','Send the synthetic update?',$3,$4)",
          [lateConfirmation, ownerId, threadId, taskTurnId],
        );
        await pool.query(
          "INSERT INTO approvals(id,owner_id,thread_id,turn_id,action,args,confirmation_message_id) VALUES($1,$2,$3,$4,'GMAIL_SEND_EMAIL','{}',$5)",
          [lateApproval, ownerId, threadId, taskTurnId, lateConfirmation],
        );
        await pool.query(
          "UPDATE turns SET status='waiting',waiting_reason='approval' WHERE id=$1",
          [taskTurnId],
        );
        const decline = await application.app.inject({
          method: 'POST',
          url: '/api/messages',
          headers,
          payload: {
            threadId,
            text: 'Decline',
            replyToMessageId: lateConfirmation,
            approvalAnswer: { approvalId: lateApproval, approved: false },
          },
        });
        assert.equal(decline.statusCode, 200, decline.body);
        assert.equal(
          (await pool.query('SELECT status FROM approvals WHERE id=$1', [lateApproval])).rows[0]
            .status,
          'declined',
        );
        const stopped = await post({
          ...command,
          requestId: randomUUID(),
          command: 'stop',
          target: taskMessageId,
        });
        assert.equal(stopped.statusCode, 200, stopped.body);
        assert.equal((await taskRevision()).state, 'cancelled');
        assert.equal(
          (await pool.query('SELECT status FROM turns WHERE id=$1', [taskTurnId])).rows[0].status,
          'cancelled',
        );
        assert.equal(
          (await pool.query('SELECT status FROM approvals WHERE id=$1', [approvalId])).rows[0]
            .status,
          'pending',
        );
        const restarted = await send({
          ...taskReply,
          messageId: randomUUID(),
          replyToMessageId: taskMessageId,
        });
        assert.equal(restarted.statusCode, 202, restarted.body);
        assert.deepEqual(await taskRevision(), {
          turn_id: restarted.json().turnId,
          revision: taskBeforeQuote.revision + 2,
          state: 'open',
        });
        assert.deepEqual(
          (
            await pool.query('SELECT status,execution_turn_id FROM approvals WHERE id=$1', [
              approvalId,
            ])
          ).rows[0],
          { status: 'pending', execution_turn_id: null },
        );
        assert.equal((await send({ ...quote, replyToMessageId: undefined })).statusCode, 409);
        assert.equal(
          (await send({ ...quote, messageId: randomUUID(), replyToMessageId: randomUUID() }))
            .statusCode,
          409,
        );
        const turnCount = async () =>
          (
            await pool.query('SELECT count(*)::int AS count FROM turns WHERE owner_id=$1', [
              ownerId,
            ])
          ).rows[0].count;
        const beforeReaction = await turnCount();
        const reaction = {
          ...command,
          requestId: randomUUID(),
          command: 'react',
          target: shown.id,
          reaction: '👍',
        };
        const reacted = await post(reaction);
        assert.equal(reacted.statusCode, 200, reacted.body);
        assert.equal((await post(reaction)).statusCode, 200);
        assert.equal((await post({ ...reaction, reaction: '👎' })).statusCode, 409);
        assert.equal(
          (await pool.query('SELECT reaction FROM messages WHERE id=$1', [shown.id])).rows[0]
            .reaction,
          '👍',
        );
        const removed = await post({ ...reaction, requestId: randomUUID(), reaction: null });
        assert.equal(removed.statusCode, 200, removed.body);
        assert.equal(
          (await pool.query('SELECT reaction FROM messages WHERE id=$1', [shown.id])).rows[0]
            .reaction,
          null,
        );
        assert.equal(await turnCount(), beforeReaction);
        for (const kind of ['memory', 'usage']) {
          const report = await post({ ...command, requestId: randomUUID(), command: kind });
          assert.equal(report.statusCode, 200, report.body);
        }
        await application.channels!.drain();
        const files = () =>
          application.app.inject({ url: cedarChannel.filesPath, headers: bearer });
        const noticeState = async () => {
          const state = await application.app.inject({
            url: '/api/state?cedarFileNoticeNames=1',
            headers: bearer,
          });
          assert.equal(state.statusCode, 200, state.body);
          return state.json();
        };
        const notices = async () =>
          ((await noticeState()).cedarFileNotices ?? []) as { messageId: string; kind: string }[];
        const noticeDetails = async (id: string) =>
          ((await noticeState()).cedarFileNoticeDetails ?? []).find(
            (item: { messageId: string }) => item.messageId === id,
          );
        const noticeItems = async (id: string) =>
          ((await noticeState()).cedarFileNoticeItems ?? []).find(
            (item: { messageId: string }) => item.messageId === id,
          )?.items;
        const listing = await files();
        assert.equal(listing.statusCode, 200, listing.body);
        const reports = listing.json().files as Array<{
          id: string;
          messageId: string;
          name: string;
          size: number;
        }>;
        assert.ok(
          reports.some((file) => file.name.endsWith('.md')),
          listing.body,
        );
        assert.ok(
          reports.some((file) => file.name.endsWith('.pdf')),
          listing.body,
        );
        const reportPath = cedarChannel.filesPath + '/' + reports[0]!.id;
        const downloaded = await application.app.inject({ url: reportPath, headers: bearer });
        assert.equal(downloaded.statusCode, 200, downloaded.body);
        assert.equal(downloaded.headers['content-type'], 'application/octet-stream');
        assert.equal(downloaded.rawPayload.length, reports[0]!.size);
        assert.equal((await application.app.inject({ url: reportPath, headers })).statusCode, 401);
        const report = reports[0]!;
        const fallbackId = randomUUID();
        const fallbackText = `Fixture fallback [report](/api/artifacts/${report.id}).`;
        await pool.query('UPDATE artifacts SET deleting_at=now() WHERE id=$1', [report.id]);
        await pool.query(
          `INSERT INTO messages (id,owner_id,role,text,thread_id,turn_id,attachments)
           SELECT $1,$2,'assistant',$6,$3,u.id,r.attachments
           FROM turns u CROSS JOIN messages r WHERE u.message_id=$4 AND r.id=$5`,
          [fallbackId, ownerId, threadId, quote.messageId, report.messageId, fallbackText],
        );
        await application.channels!.drain();
        assert.deepEqual(
          (
            await pool.query(
              'SELECT state,attachment_delivery FROM channel_outbox WHERE message_id=$1',
              [fallbackId],
            )
          ).rows[0],
          { state: 'sent', attachment_delivery: [] },
        );
        assert.deepEqual(
          (await notices()).find((row) => row.messageId === fallbackId),
          {
            messageId: fallbackId,
            kind: 'unavailable',
          },
        );
        assert.deepEqual(await noticeDetails(fallbackId), {
          messageId: fallbackId,
          tooLarge: 0,
          unavailable: 1,
        });
        const cookieState = await application.app.inject({ url: '/api/state', headers });
        assert.equal(cookieState.statusCode, 200, cookieState.body);
        assert.equal(cookieState.json().cedarFileNotices, undefined);
        assert.equal(cookieState.json().cedarFileNoticeDetails, undefined);
        await pool.query('UPDATE messages SET text=$2 WHERE id=$1', [
          fallbackId,
          `Unrelated [report](/api/artifacts/${randomUUID()}).`,
        ]);
        assert.ok(!(await notices()).some((row) => row.messageId === fallbackId));
        await pool.query('UPDATE messages SET text=$2 WHERE id=$1', [fallbackId, fallbackText]);
        await pool.query("UPDATE channel_outbox SET state='uncertain' WHERE message_id=$1", [
          fallbackId,
        ]);
        assert.ok(!(await notices()).some((row) => row.messageId === fallbackId));
        await pool.query("UPDATE channel_outbox SET state='sent' WHERE message_id=$1", [
          fallbackId,
        ]);
        const mixedId = randomUUID();
        const availableReport = reports[1]!;
        const unavailablePath = (
          await pool.query<{ storage_path: string }>(
            'UPDATE artifacts SET deleting_at=NULL WHERE id=$1 RETURNING storage_path',
            [report.id],
          )
        ).rows[0]!.storage_path;
        await rename(unavailablePath, `${unavailablePath}.fixture`);
        try {
          await pool.query(
            `INSERT INTO messages (id,owner_id,role,text,thread_id,turn_id,attachments)
             SELECT $1,$2,'assistant',$6,$3,u.id,r.attachments||a.attachments
             FROM turns u CROSS JOIN messages r CROSS JOIN messages a
             WHERE u.message_id=$4 AND r.id=$5 AND a.id=$7`,
            [
              mixedId,
              ownerId,
              threadId,
              quote.messageId,
              report.messageId,
              `Two reports: [first](/api/artifacts/${report.id}) and [second](/api/artifacts/${availableReport.id}).`,
              availableReport.messageId,
            ],
          );
          await application.channels!.drain();
        } finally {
          await rename(`${unavailablePath}.fixture`, unavailablePath);
        }
        assert.deepEqual(
          (
            await pool.query(
              'SELECT attachment_delivery,attachment_omissions FROM channel_outbox WHERE message_id=$1',
              [mixedId],
            )
          ).rows[0],
          {
            attachment_delivery: [availableReport.id],
            attachment_omissions: [{ id: report.id, kind: 'unavailable', name: report.name }],
          },
        );
        assert.deepEqual(await noticeDetails(mixedId), {
          messageId: mixedId,
          tooLarge: 0,
          unavailable: 1,
        });
        assert.deepEqual(await noticeItems(mixedId), [{ name: report.name, kind: 'unavailable' }]);
        const ordinaryState = await application.app.inject({ url: '/api/state', headers: bearer });
        assert.equal(ordinaryState.statusCode, 200);
        assert.equal(ordinaryState.json().cedarFileNoticeItems, undefined);
        const cookieOnly = await application.app.inject({
          url: '/api/state?cedarFileNoticeNames=1',
          headers,
        });
        assert.equal(cookieOnly.statusCode, 200);
        assert.equal(cookieOnly.json().cedarFileNoticeItems, undefined);
        await pool.query('UPDATE messages SET hidden_at=now() WHERE id=$1', [mixedId]);
        assert.equal(await noticeDetails(mixedId), undefined);
        assert.equal(await noticeItems(mixedId), undefined);
        const privateReplyId = randomUUID();
        await pool.query(
          `INSERT INTO messages (id,owner_id,role,text,thread_id,turn_id,attachments)
           SELECT $1,$2,'assistant',$6,$3,u.id,r.attachments
           FROM turns u CROSS JOIN messages r WHERE u.message_id=$4 AND r.id=$5`,
          [
            privateReplyId,
            ownerId,
            threadId,
            quote.messageId,
            report.messageId,
            'Open the [private review](https://nod.example.invalid/payments/fixture).',
          ],
        );
        await application.channels!.drain();
        assert.deepEqual(
          (
            await pool.query(
              'SELECT state,attachment_delivery FROM channel_outbox WHERE message_id=$1',
              [privateReplyId],
            )
          ).rows[0],
          { state: 'sent', attachment_delivery: [] },
        );
        assert.ok(!(await notices()).some((row) => row.messageId === privateReplyId));
        assert.equal(await noticeItems(privateReplyId), undefined);
        await pool.query('UPDATE messages SET hidden_at=now() WHERE id=$1', [report.messageId]);
        assert.ok(
          !(await files()).json().files.some((file: { id: string }) => file.id === report.id),
        );
        assert.equal(
          (await application.app.inject({ url: reportPath, headers: bearer })).statusCode,
          404,
        );
        const large = reports[1]!;
        const storage = await pool.query<{ storage_path: string }>(
          'SELECT storage_path FROM artifacts WHERE id=$1 AND owner_id=$2',
          [large.id, ownerId],
        );
        const limit = 50 * 1024 * 1024;
        const largePath = cedarChannel.filesPath + '/' + large.id;
        const negotiated = '?maxBytes=52428800';
        await pool.query('UPDATE messages SET hidden_at=NULL WHERE id=$1', [report.messageId]);
        await pool.query(
          'UPDATE channel_outbox SET attachment_omissions=NULL WHERE message_id=$1',
          [large.messageId],
        );
        for (const size of [limit, limit + 1]) {
          await truncate(storage.rows[0]!.storage_path, size);
          await pool.query('UPDATE artifacts SET size=$2 WHERE id=$1 AND owner_id=$3', [
            large.id,
            size,
            ownerId,
          ]);
          await pool.query(
            `UPDATE messages SET attachments=jsonb_set(attachments,'{0,size}',to_jsonb($2::int)),text=$5
             WHERE id=$1 AND owner_id=$3 AND attachments->0->>'id'=$4`,
            [
              large.messageId,
              size,
              ownerId,
              large.id,
              `Fixture output [report](/api/artifacts/${large.id}).`,
            ],
          );
          const oldListing = (await files()).json().files;
          assert.ok(oldListing.some((file: { id: string }) => file.id === report.id));
          assert.ok(!oldListing.some((file: { id: string }) => file.id === large.id));
          assert.equal(
            (await application.app.inject({ url: largePath, headers: bearer })).statusCode,
            404,
          );
          const listing = await application.app.inject({
            url: cedarChannel.filesPath + negotiated,
            headers: bearer,
          });
          assert.equal(
            listing
              .json()
              .files.some(
                (file: { id: string; size: number }) => file.id === large.id && file.size === size,
              ),
            size === limit,
          );
          const download = await application.app.inject({
            url: largePath + negotiated,
            headers: bearer,
          });
          assert.equal(download.statusCode, size === limit ? 200 : 404);
          if (size === limit) assert.equal(download.rawPayload.length, size);
          assert.deepEqual(
            (await notices()).find((row) => row.messageId === large.messageId),
            size === limit ? undefined : { messageId: large.messageId, kind: 'tooLarge' },
          );
          assert.equal(await noticeItems(large.messageId), undefined);
          assert.ok(listing.json().files.some((file: { id: string }) => file.id === report.id));
        }
        const overflowId = randomUUID();
        const extraOversize = Array.from({ length: 100 }, (_, index) => ({
          id: randomUUID(),
          name: `oversize-${index}.pdf`,
          size: limit + 1,
        }));
        const overflowLinks = [large, ...extraOversize, report]
          .map(({ id }) => `[report](/api/artifacts/${id})`)
          .join(' ');
        await pool.query('UPDATE messages SET hidden_at=now() WHERE id=$1', [report.messageId]);
        await pool.query(
          `INSERT INTO messages (id,owner_id,role,text,thread_id,turn_id,attachments)
           SELECT $1,$2,'assistant',$6,$3,u.id,a.attachments||$8::jsonb||r.attachments
           FROM turns u CROSS JOIN messages r CROSS JOIN messages a
           WHERE u.message_id=$4 AND r.id=$5 AND a.id=$7`,
          [
            overflowId,
            ownerId,
            threadId,
            quote.messageId,
            report.messageId,
            overflowLinks,
            large.messageId,
            JSON.stringify(extraOversize),
          ],
        );
        await application.channels!.drain();
        assert.deepEqual(
          (
            await pool.query(
              'SELECT attachment_delivery,attachment_omissions FROM channel_outbox WHERE message_id=$1',
              [overflowId],
            )
          ).rows[0],
          {
            attachment_delivery: [report.id],
            attachment_omissions: [large, ...extraOversize].map(({ id, name }) => ({
              id,
              kind: 'tooLarge',
              name,
            })),
          },
        );
        assert.deepEqual(await noticeDetails(overflowId), {
          messageId: overflowId,
          tooLarge: 99,
          unavailable: 0,
        });
        assert.deepEqual(
          await noticeItems(overflowId),
          [large, ...extraOversize].slice(0, 10).map(({ name }) => ({ name, kind: 'tooLarge' })),
        );
        assert.ok(
          (await files())
            .json()
            .files.some(
              (file: { id: string; messageId: string }) =>
                file.id === report.id && file.messageId === overflowId,
            ),
        );
        const availableAfterOverflow = await application.app.inject({
          url: reportPath,
          headers: bearer,
        });
        assert.equal(availableAfterOverflow.statusCode, 200, availableAfterOverflow.body);
        assert.deepEqual(availableAfterOverflow.rawPayload, downloaded.rawPayload);
        const clear = { ...command, requestId: randomUUID(), command: 'clear' };
        assert.equal((await post(clear)).statusCode, 400);
        const cleared = await post({ ...clear, confirmClear: true });
        assert.equal(cleared.statusCode, 200, cleared.body);
        assert.equal((await post({ ...clear, confirmClear: true })).statusCode, 200);
        const result = await pool.query(
          'SELECT count(*)::int AS count FROM channel_inbox WHERE source_id=$1',
          [`cedar-command:${clear.requestId}`],
        );
        assert.equal(result.rows[0].count, 1);
        assert.deepEqual(await notices(), []);
        assert.equal(
          (await application.app.inject({ url: reportPath, headers: bearer })).statusCode,
          404,
        );
      });

      await t.test(
        'Cedar validates reviewed media and submits its spoken request to the runtime once',
        async () => {
          const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
          const route = cedarChannel.attachmentsPath + '?media=1';
          const capability = await application.app.inject({ url: route, headers: bearer });
          assert.deepEqual(capability.json(), {
            version: 1,
            attachments: true,
            reviewedMedia: true,
          });
          assert.equal((await application.app.inject({ url: route, headers })).statusCode, 401);
          const { threadId, chatClearedAt = null } = (
            await application.app.inject({ url: '/api/state', headers: bearer })
          ).json();

          const audio = Buffer.alloc(44 + 320);
          audio.write('RIFF', 0);
          audio.writeUInt32LE(audio.length - 8, 4);
          audio.write('WAVEfmt ', 8);
          audio.writeUInt32LE(16, 16);
          audio.writeUInt16LE(1, 20);
          audio.writeUInt16LE(1, 22);
          audio.writeUInt32LE(16_000, 24);
          audio.writeUInt32LE(32_000, 28);
          audio.writeUInt16LE(2, 32);
          audio.writeUInt16LE(16, 34);
          audio.write('data', 36);
          audio.writeUInt32LE(320, 40);
          audio.fill(0x1a, 44);
          const wrongFormat = Buffer.from(audio);
          wrongFormat.writeUInt16LE(3, 20);
          const contact = (field: string) =>
            Buffer.from(
              ['BEGIN:VCARD', 'VERSION:3.0', 'FN:Contact', field, 'END:VCARD', ''].join('\r\n'),
            );
          const phone = contact('TEL:+12025550101');
          const email = contact('EMAIL:fixture@example.test');
          const pin = Buffer.from('{"longitude":12.25,"latitude":-7}');
          const parts = [
            { kind: 'voice', mimeType: 'audio/wav', name: 'Reviewed voice.wav', bytes: audio },
            {
              kind: 'contact',
              mimeType: 'text/vcard',
              name: 'Contact.vcf',
              bytes: phone,
            },
            {
              kind: 'contact',
              mimeType: 'text/vcard',
              name: 'Contact.vcf',
              bytes: email,
            },
            {
              kind: 'location',
              mimeType: 'application/json',
              name: 'Reviewed pin.json',
              bytes: pin,
            },
          ] as const;
          type Part = {
            kind?: string;
            mimeType: string;
            name: string;
            bytes: Buffer;
            size?: number;
          };
          const context = { threadId, chatClearedAt, text: 'Use these selected details.' };
          const send = (
            files: readonly Part[],
            message = { ...context, messageId: randomUUID() },
          ) =>
            injectCedarUpload(
              {
                ...message,
                files: files.map(({ bytes, size, ...file }) => ({
                  ...file,
                  size: size ?? bytes.length,
                })),
              },
              files.map(({ bytes }) => bytes),
              bearer,
            );
          const stickersCapability = await application.app.inject({
            url: route + '&stickers=1',
            headers: bearer,
          });
          assert.deepEqual(stickersCapability.json(), { ...capability.json(), stickers: true });
          const webp = {
            kind: 'sticker',
            name: 'Synthetic.WeBp',
            mimeType: 'image/webp',
            bytes: Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ/Y/+ByKi/wEA', 'base64'),
          };
          const webm = {
            kind: 'sticker',
            name: 'Synthetic.webm',
            mimeType: 'video/webm',
            bytes: Buffer.from(
              'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAKVEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEzTbuMU6uEHFO7a1OsggJ/7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAf0AAAAAAABZUrmvYrgEAAAAAAABP14EBc8WIJENoitx0m3WcgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QHc1lA4JGwggIAuoHgmoECVbCEVbmBAVXugQDsAQAAAAAAAAIAABJUw2f+c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2My4xLjEwMnNz2WPAi2PFiCRDaIrcdJt1Z8ikRaOHRU5DT0RFUkSHl0xhdmM2My4xLjEwMiBsaWJ2cHgtdnA5Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC41MDAwMDAwMDAAH0O2dUDD54EAo8WBAACAgkmDQgAf8A32ADgkHBhKEABYYfY/47Jo6Dr6QAAAAAAQEj1q5NNKmc8yRHhtoCUvABI9auTTSpnPMkR4baAlLwCjoYEAfQCGAECSnABQAQACACasAAAAAAAFXoxhLGBejGEsYKOygQD6AIYAQJKcAE7hAAGAYAAAAAAADgEJV9Afzo5ioZbnwBIAAQlX0B/OjmKhlufAEgCjoIEBdwCGAECSnABQAQABgCAAAAAAAAVejGEsYF6MYSxgHFO7a5G7j7OBALeK94EB8YIBtvCBAw==',
              'base64',
            ),
          };
          const tgs = {
            kind: 'sticker',
            name: 'Synthetic.tgs',
            mimeType: 'application/x-tgsticker',
            bytes: gzipSync(JSON.stringify({ layers: [], w: 16, h: 16, fr: 30, ip: 0, op: 3 })),
          };
          const wideCanvas = Buffer.concat([
            webp.bytes.subarray(0, 12),
            Buffer.from('565038580a00000000000000000200000000', 'hex'),
            webp.bytes.subarray(12),
          ]);
          wideCanvas.writeUInt32LE(wideCanvas.length - 8, 4);
          const nonVideoTrack = Buffer.from(webm.bytes);
          const codec = nonVideoTrack.indexOf('V_VP9');
          assert.ok(codec > 0);
          nonVideoTrack.write('A_OPS', codec);
          for (const file of [
            { ...webp, bytes: wideCanvas },
            { ...webm, bytes: nonVideoTrack },
            { ...webm, bytes: webm.bytes.subarray(0, 8) },
            { ...webp, mimeType: webm.mimeType },
            { ...webp, bytes: tgs.bytes },
            { ...tgs, bytes: gzipSync('{"unexpected":true}') },
          ]) {
            assert.equal((await send([file])).statusCode, 400);
          }
          assert.equal((await send([{ ...tgs, size: 65537 }])).statusCode, 413);
          const stickerMessage = { ...context, messageId: randomUUID() };
          const stickers = [webp, tgs, webm, { ...webm, kind: undefined }];
          const stickerReceipt = await send(stickers, stickerMessage);
          assert.equal(stickerReceipt.statusCode, 202, stickerReceipt.body);
          assert.deepEqual((await send(stickers, stickerMessage)).json(), stickerReceipt.json());
          const stored = (
            await pool.query('SELECT attachments FROM messages WHERE id=$1 AND owner_id=$2', [
              stickerMessage.messageId,
              ownerId,
            ])
          ).rows[0].attachments;
          assert.deepEqual(
            stored.map((file: MessagingAttachment) => [file.name, file.mimeType, file.source]),
            stickers.map((file) => [file.name, file.mimeType, file.kind]),
          );
          const [voice, phoneCard, emailCard, location] = parts;
          for (const input of [
            [{ ...voice, kind: 'unknown' }],
            [{ ...voice, mimeType: 'audio/mp4' }],
            [{ ...voice, bytes: wrongFormat }],
            [voice, voice],
            [
              {
                ...phoneCard,
                bytes: Buffer.from(phone.toString().replace('FN:Contact', 'FN:Fixture Name')),
              },
            ],
            [{ ...phoneCard, bytes: contact('TEL:+12025550101\r\nEMAIL:fixture@example.test') }],
            [{ ...phoneCard, bytes: contact('NOTE:Hidden') }],
            [{ ...phoneCard, bytes: contact('EMAIL:fixture@example.test\u2028') }],
            [{ ...location, bytes: Buffer.from('{"latitude":91,"longitude":-7}') }],
            [{ ...location, bytes: Buffer.from('{"latitude":1,"longitude":-7,"name":"Hidden"}') }],
          ]) {
            const rejected = await send(input);
            assert.equal(rejected.statusCode, 400, rejected.body);
          }
          assert.equal((await send([{ ...voice, size: 25 * 1024 * 1024 + 1 }])).statusCode, 413);
          assert.equal((await send([{ ...phoneCard, size: 8193 }])).statusCode, 413);
          assert.equal(cedarSpeechInputs.length, 0);

          cedarSpeechConfigured = false;
          try {
            const setup = await send([voice]);
            assert.equal(setup.statusCode, 412, setup.body);
            assert.deepEqual(setup.json(), { error: 'nod_speech_setup_required' });
            assert.equal(cedarSpeechInputs.length, 0);
          } finally {
            cedarSpeechConfigured = true;
          }
          const privateTurn = randomUUID();
          const payment = randomUUID();
          await pool.query(
            `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,channel)
             VALUES($1,$2,$3,$1,'user','Synthetic payment fixture','running','web')`,
            [privateTurn, ownerId, threadId],
          );
          await pool.query(
            `INSERT INTO vault_payments(id,owner_id,thread_id,turn_id,origin,amount_minor,currency,
             card_id,fields,document,destinations)
             VALUES($1,$2,$3,$4,'https://payment.example.invalid',100,'USD','fixture','{}','fixture','{}')`,
            [payment, ownerId, threadId, privateTurn],
          );
          const pendingMessage = { ...context, text: '', messageId: randomUUID() };
          try {
            const pending = await send([voice], pendingMessage);
            assert.equal(pending.statusCode, 422, pending.body);
            assert.deepEqual(pending.json(), { error: 'private_attachment_transcript' });
            assert.equal(cedarSpeechInputs.length, 0);
            assert.equal(
              (await pool.query('SELECT 1 FROM messages WHERE id=$1', [pendingMessage.messageId]))
                .rowCount,
              0,
            );
          } finally {
            await pool.query("UPDATE vault_payments SET status='cancelled' WHERE id=$1", [payment]);
            await pool.query("UPDATE turns SET status='succeeded',finished_at=now() WHERE id=$1", [
              privateTurn,
            ]);
          }

          const privateMessage = { ...context, messageId: randomUUID() };
          cedarSpeechTranscript = '334455';
          try {
            const refusal = await send([voice], privateMessage);
            assert.equal(refusal.statusCode, 422, refusal.body);
            assert.deepEqual(refusal.json(), { error: 'private_attachment_transcript' });
            assert.equal(
              (await pool.query('SELECT 1 FROM messages WHERE id=$1', [privateMessage.messageId]))
                .rowCount,
              0,
            );
          } finally {
            cedarSpeechTranscript = 'Synthetic Cedar voice request';
          }

          const splitMessage = { ...context, text: 'verification code', messageId: randomUUID() };
          cedarSpeechTranscript = 'is 334455';
          try {
            const split = await send([voice], splitMessage);
            assert.equal(split.statusCode, 422, split.body);
            assert.deepEqual(split.json(), { error: 'private_attachment_transcript' });
            assert.equal(
              (await pool.query('SELECT 1 FROM messages WHERE id=$1', [splitMessage.messageId]))
                .rowCount,
              0,
            );
          } finally {
            cedarSpeechTranscript = 'Synthetic Cedar voice request';
          }

          const message = { ...context, messageId: randomUUID() };
          const accepted = await send(parts, message);
          assert.equal(accepted.statusCode, 202, accepted.body);
          const receipt = accepted.json();
          assert.deepEqual((await send(parts, message)).json(), receipt);
          assert.equal(
            (await send([{ ...voice, kind: undefined }, phoneCard, emailCard, location], message))
              .statusCode,
            409,
          );
          assert.equal(cedarSpeechInputs.length, 3);
          const speech = cedarSpeechInputs.at(-1)!;
          assert.deepEqual(speech.bytes, audio);
          assert.equal(speech.mimeType, 'audio/wav');
          const saved = (
            await pool.query(
              `SELECT m.text,m.approval_answer,u.explicit_new,a.turn_id AS usage_turn
             FROM messages m JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
             LEFT JOIN model_usage a ON a.id=$2 AND a.owner_id=m.owner_id WHERE m.id=$1`,
              [message.messageId, speech.usageId],
            )
          ).rows[0];
          assert.deepEqual(saved, {
            text: message.text,
            approval_answer: null,
            explicit_new: true,
            usage_turn: receipt.turnId,
          });
          const words = await recentOwnerWords(pool, ownerId, threadId, [message.messageId]);
          assert.equal(
            words.words.userMessages?.find((word) => word.id === message.messageId)?.canAuthorize,
            false,
          );

          const { startThreadWorkers } = await import('../src/server/thread.ts');
          let runReviewedTurn!: (turn: RuntimeContext) => void;
          const runtime = new Promise<RuntimeContext>((resolve) => {
            runReviewedTurn = resolve;
          });
          await startThreadWorkers({
            runTurn: async (turn) => {
              if (turn.turnId === receipt.turnId) runReviewedTurn(turn);
              return { status: 'succeeded' };
            },
            speech: createSpeech(adapters.speech!),
            requestCredential: async () => assert.fail('No fixture credential request.'),
            integration: async () => assert.fail('No fixture integration.'),
            browserStep: async () => assert.fail('No fixture browser step.'),
            manage: async () => assert.fail('No fixture settings change.'),
          });
          const runtimeContext = await Promise.race([
            runtime,
            wait(5000, undefined, { ref: false }).then(() =>
              assert.fail('Cedar turn did not run.'),
            ),
          ]);
          assert.equal(
            runtimeContext.prompt,
            'Use these selected details.\n\nSynthetic Cedar voice request',
          );
          assert.deepEqual(
            runtimeContext.attachments.map(({ mimeType, source }) => ({ mimeType, source })),
            parts.map(({ mimeType, kind }) => ({
              mimeType,
              source: kind === 'voice' ? undefined : kind,
            })),
          );
        },
      );
      await t.test(
        'the Cedar model relay projects exact safe destinations and compares the selection atomically',
        async (t) => {
          const { createCedarTransport } = await import('../src/providers/chat-sdk/cedar.ts');
          const { createRegisteredMessagingTransport } =
            await import('../src/providers/chat-sdk/combined.ts');
          await application.channels!.replaceTransport(
            createRegisteredMessagingTransport(cedarChannel.id, createCedarTransport()),
          );
          const bearer = { host: headers.host, authorization: `Bearer ${authToken}` };
          const list = (auth = bearer as Record<string, string>) =>
            application.app.inject({ url: cedarChannel.modelsPath, headers: auth });
          const update = (payload: object, auth = bearer as Record<string, string>) =>
            application.app.inject({
              method: 'PUT',
              url: cedarChannel.modelsPath,
              headers: auth,
              payload,
            });
          assert.equal((await list()).statusCode, 503);
          await models.initialize();
          const localKey = 'fixture-model-key-WXYZ';
          const cloudKey = 'sk-proj-fixture-cloud-model-key';
          await models.addEndpoint('http://localhost:11434/v1', localKey);
          await models.addEndpoint('https://hidden.example.test/private-prefix', localKey);
          await models.addKey('openai', cloudKey);
          await models.addKey('openrouter', 'sk-or-fixture-gateway-model-key');
          let checks = 0;
          await models.setSelectionCheck(async () => {
            checks++;
          });
          assert.equal((await list(headers)).statusCode, 401);
          const response = await list();
          assert.equal(response.statusCode, 200, response.body);
          assert.equal(response.headers['cache-control'], 'no-store');
          assert.ok(response.rawPayload.length <= cedarModelPayloadLimit);
          assert.doesNotMatch(
            response.body,
            /private-local-model-id|fixture-model-key|WXYZ|fixture-cloud-model-key|keyEnding|hidden\.example|private-prefix|\/Users|gateway|Duplicate/,
          );
          const first = cedarModelSnapshot.parse(response.json());
          assert.equal(first.choices.length, 2);
          const local = first.choices.find((choice) => choice.provider === 'compatible')!;
          const cloud = first.choices.find((choice) => choice.provider === 'openai')!;
          assert.equal(local.origin, 'http://localhost:11434');
          assert.equal(cloud.origin, 'https://api.openai.com');
          const selectionOf = ({ connectionId, modelId }: typeof local, effort: 'off' | 'low') => ({
            connectionId,
            modelId,
            effort,
          });
          const chooseCloud = selectionOf(cloud, 'low');
          const chooseLocal = selectionOf(local, first.selection?.effort === 'off' ? 'low' : 'off');
          const seed = { expected: first.selection, selection: chooseCloud };
          assert.equal((await update(seed, headers)).statusCode, 401);
          assert.equal(
            (await update({ ...seed, baseUrl: 'https://unapproved.example.test/' })).statusCode,
            400,
          );
          const before = checks;
          assert.equal(
            (await update({ ...seed, selection: { ...chooseCloud, effort: 'high' } })).statusCode,
            409,
          );
          assert.equal(checks, before);
          const race = await Promise.all([
            update(seed),
            update({ ...seed, selection: chooseLocal }),
          ]);
          assert.deepEqual(race.map((result) => result.statusCode).sort(), [200, 409]);
          assert.equal(checks, before + 1);
          const saved = cedarModelSnapshot.parse(
            race.find((result) => result.statusCode === 200)!.json(),
          );
          assert.deepEqual(
            cedarModelSnapshot.parse((await list()).json()).selection,
            saved.selection,
          );

          const web = await application.app.inject({
            method: 'PUT',
            url: '/api/models/selection',
            headers,
            payload: { connectionId: cloud.connectionId, modelId: 'gpt-6.1-sol', effort: 'off' },
          });
          assert.equal(web.statusCode, 200, web.body);
          const changedByWeb = cedarModelSnapshot.parse((await list()).json());
          assert.equal((await update({ ...seed, expected: saved.selection })).statusCode, 409);
          assert.deepEqual(changedByWeb.selection, selectionOf(cloud, 'off'));

          await modelStore.change((state) => {
            const row = state.connections.find((item) => item.id === local.connectionId)!;
            assert.equal(row.credential?.type, 'endpoint');
            const url = 'http://localhost:1234/v1';
            row.credential = { type: 'endpoint', url, key: localKey };
            for (const model of row.models) model.spec.baseUrl = url;
          });
          const beforeRetarget = checks;
          assert.equal(
            (await update({ expected: changedByWeb.selection, selection: chooseLocal })).statusCode,
            409,
          );
          assert.equal(checks, beforeRetarget);
          const relisted = cedarModelSnapshot.parse((await list()).json());
          const retargeted = relisted.choices.find(
            (choice) => choice.connectionId === local.connectionId,
          )!;
          assert.equal(retargeted.origin, 'http://localhost:1234');
          assert.notEqual(retargeted.modelId, local.modelId);
          assert.equal(
            (
              await update({
                expected: relisted.selection,
                selection: selectionOf(retargeted, 'off'),
              })
            ).statusCode,
            200,
          );
          assert.equal(models.view().selection?.modelId, 'private-local-model-id');
          assert.equal(checks, beforeRetarget + 1);

          await t.test(
            'backups hide choices and reject a previously reviewed selection',
            async () => {
              const previouslyReviewed = cedarModelSnapshot.parse((await list()).json());
              const before = checks;
              await models.setBackups([
                { connectionId: cloud.connectionId, modelId: 'gpt-6.1-sol', effort: 'off' },
              ]);
              try {
                const unavailable = await list();
                assert.equal(unavailable.statusCode, 503);
                assert.deepEqual(unavailable.json(), { error: 'cedar_models_unavailable' });
                const stale = await update({
                  expected: previouslyReviewed.selection,
                  selection: chooseCloud,
                });
                assert.equal(stale.statusCode, 409);
                assert.equal(checks, before);
                assert.equal(models.view().selection?.modelId, 'private-local-model-id');
                const web = await application.app.inject({
                  method: 'PUT',
                  url: '/api/models/selection',
                  headers,
                  payload: {
                    connectionId: local.connectionId,
                    modelId: 'private-local-model-id',
                    effort: 'low',
                  },
                });
                assert.equal(web.statusCode, 200, web.body);
                assert.equal(models.view().selection?.effort, 'low');
                assert.equal(models.view().backups.length, 1);
              } finally {
                await models.setBackups([]);
              }
            },
          );

          await modelStore.change((state) => {
            const row = state.connections.find((item) => item.id === local.connectionId)!;
            for (let index = 0; index < 140; index++) {
              row.models.push(
                exampleModel(
                  `fixture-catalog-${index}`,
                  `Fixture catalog ${index}`,
                  'compatible',
                  'openai-completions',
                  'http://localhost:1234/v1',
                ),
              );
            }
          });
          const bounded = await list();
          const boundedModels = cedarModelSnapshot.parse(bounded.json());
          assert.equal(boundedModels.choices.length, 128);
          assert.equal(boundedModels.choices[0]?.modelId, boundedModels.selection?.modelId);
          assert.ok(bounded.rawPayload.length <= cedarModelPayloadLimit);
          const disableCedar = () =>
            application.channels!.replaceTransport({
              ...createRegisteredMessagingTransport(cedarChannel.id, createCedarTransport()),
              channels: [],
            });
          const origin = await application.app.listen({ host: '127.0.0.1', port: 0 });
          const waitingForLock = async (pid: number, expected: boolean) => {
            for (let attempt = 0; attempt < 200; attempt++) {
              const state = await admin.query<{ blocked: boolean }>(
                `SELECT EXISTS (
                SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))
                AND query='SELECT 1 FROM nod_locks WHERE key=$1 FOR UPDATE'
              ) AS blocked`,
                [pid],
              );
              if (state.rows[0]?.blocked === expected) return;
              await wait(5);
            }
            assert.fail(
              expected
                ? 'The fixture PUT never waited for the model lock.'
                : 'The cancelled PUT kept waiting for the model lock.',
            );
          };
          const beforeCancellation = checks;
          for (const revoke of [false, true]) {
            await t.test(
              revoke
                ? 'relay revocation cancels a PUT waiting on the model lock'
                : 'a closed socket cancels a PUT waiting on the model lock',
              async () => {
                const before = (await modelStore.read()).selection;
                const holder = await pool.connect();
                const request = httpRequest(origin + cedarChannel.modelsPath, {
                  method: 'PUT',
                  headers: { ...bearer, 'content-type': 'application/json' },
                });
                const result = new Promise<number | undefined>((resolve) => {
                  request.once('response', (response) => {
                    response.resume();
                    response.once('end', () => resolve(response.statusCode));
                  });
                  request.once('error', () => resolve(undefined));
                });
                try {
                  await holder.query('BEGIN');
                  await holder.query('SELECT 1 FROM nod_locks WHERE key=$1 FOR UPDATE', [
                    'models:route-fixture',
                  ]);
                  const { pid } = (
                    await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
                  ).rows[0]!;
                  request.end(
                    JSON.stringify({
                      expected: boundedModels.selection,
                      selection: selectionOf(retargeted, 'off'),
                    }),
                  );
                  await waitingForLock(pid, true);
                  if (revoke) await disableCedar();
                  else request.destroy();
                  await waitingForLock(pid, false);
                  assert.equal(await result, revoke ? 503 : undefined);
                } finally {
                  request.destroy();
                  await holder.query('ROLLBACK');
                  holder.release();
                }
                assert.deepEqual((await modelStore.read()).selection, before);
                assert.equal(checks, beforeCancellation);
              },
            );
          }
          assert.equal((await list()).statusCode, 503);
          assert.equal(
            (await update({ expected: boundedModels.selection, selection: chooseCloud }))
              .statusCode,
            503,
          );
          assert.equal(checks, beforeCancellation);
        },
      );
    } finally {
      try {
        await application.app.close();
      } finally {
        try {
          await pool.end();
        } finally {
          try {
            await admin.query(
              `DROP SCHEMA IF EXISTS ${schema} CASCADE; DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`,
            );
          } finally {
            await admin.end();
          }
        }
      }
    }
  },
);
