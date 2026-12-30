import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SpeechProviderError, type SpeechProvider } from '../../ports/speech.ts';
import type { ProviderUsageEvent } from '../../ports/provider-usage.ts';
import { isServerVoiceName, type SpeechVoice } from '../../shared/speech.ts';
import { nodFetch } from '../attribution.ts';
import { modelServiceError } from '../model-error.ts';
import { readSpeechResponse } from '../speech.ts';

export type VoiceServer = { url: string; key?: string; model?: string; voices?: string[] };

const service = 'Your voice server';
const formats: Record<string, { mimeType: string; fileName: string }> = {
  'audio/mpeg': { mimeType: 'audio/mpeg', fileName: 'reply.mp3' },
  'audio/mp3': { mimeType: 'audio/mpeg', fileName: 'reply.mp3' },
  'audio/wav': { mimeType: 'audio/wav', fileName: 'reply.wav' },
  'audio/x-wav': { mimeType: 'audio/wav', fileName: 'reply.wav' },
  'audio/ogg': { mimeType: 'audio/ogg', fileName: 'reply.ogg' },
};
const listedVoice = z.union([
  z.string(),
  z
    .object({
      id: z.string().optional(),
      voice_id: z.string().optional(),
      name: z.string().optional(),
    })
    .transform((voice) => voice.id ?? voice.voice_id ?? voice.name ?? ''),
]);
const voiceList = z.union([
  z.object({ voices: z.array(z.unknown()) }).transform((body) => body.voices),
  z.object({ data: z.array(z.unknown()) }).transform((body) => body.data),
  z.array(z.unknown()),
]);

async function send(
  server: VoiceServer,
  path: string,
  request: typeof fetch,
  timeout: number,
  signal?: AbortSignal,
  body?: unknown,
) {
  const secrets = [server.url, server.key ?? ''];
  const response = await request(`${server.url}${path}`, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      ...(server.key ? { Authorization: `Bearer ${server.key}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])]),
  }).catch((error: unknown) => {
    signal?.throwIfAborted();
    throw new SpeechProviderError(
      Object(error).name === 'TimeoutError'
        ? `${service} took too long to answer.`
        : `${service} did not answer. Check that it is running and that its address is correct.`,
    );
  });
  if (!response.ok)
    throw new SpeechProviderError((await modelServiceError(response, service, secrets)).message);
  return response;
}

async function readServerVoices(
  server: VoiceServer,
  request: typeof fetch = nodFetch,
  signal?: AbortSignal,
): Promise<SpeechVoice[]> {
  let names = server.voices ?? [];
  if (!names.length) {
    const response = await send(server, '/audio/voices', request, 15_000, signal);
    const bytes = await readSpeechResponse(response, 2 * 1024 * 1024, service);
    let list: unknown[];
    try {
      list = voiceList.parse(JSON.parse(bytes.toString()));
    } catch {
      throw new SpeechProviderError(
        `${service} returned an invalid voice list. Enter its voice names instead.`,
      );
    }
    names = list.slice(0, 500).flatMap((item) => {
      const voice = listedVoice.safeParse(item);
      return voice.success && isServerVoiceName(voice.data) ? [voice.data] : [];
    });
  }
  if (!names.length)
    throw new SpeechProviderError(`${service} lists no voices. Enter its voice names instead.`);
  return [...new Set(names)].map((name) => ({
    id: `voice-server:${name}`,
    name,
    description: 'Your voice server',
    engine: 'Server',
    source: 'voice-server',
  }));
}

async function speak(
  server: VoiceServer,
  voice: string,
  input: string,
  request: typeof fetch,
  signal?: AbortSignal,
) {
  const response = await send(server, '/audio/speech', request, 180_000, signal, {
    model: server.model || 'tts-1',
    input,
    voice,
    response_format: 'mp3',
  });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  const format = formats[type];
  if (!format) {
    await response.body?.cancel().catch(() => {});
    throw new SpeechProviderError(`${service} returned a reply that is not MP3, WAV or Ogg audio.`);
  }
  const bytes = await readSpeechResponse(response, 50 * 1024 * 1024, service);
  if (!bytes.length) throw new SpeechProviderError(`${service} returned empty audio.`);
  return { bytes, ...format };
}

export async function checkVoiceServer(server: VoiceServer, request: typeof fetch = nodFetch) {
  const [voice] = await readServerVoices(server, request);
  await speak(server, voice.name, 'Hello.', request);
}

export function createVoiceServerSpeechProvider(options: {
  connection: () => Promise<VoiceServer | undefined>;
  configured: () => boolean;
  fetch?: typeof fetch;
}): SpeechProvider {
  const request = options.fetch ?? nodFetch;
  let loaded: { server: string; voices: SpeechVoice[]; at: number } | undefined;
  async function connection(signal?: AbortSignal) {
    signal?.throwIfAborted();
    const server = await options.connection();
    signal?.throwIfAborted();
    if (!server) throw new SpeechProviderError('Your voice server is not connected.');
    return server;
  }
  async function load(server: VoiceServer, signal?: AbortSignal, force = false) {
    const key = JSON.stringify(server);
    if (loaded?.server !== key) loaded = undefined;
    if (loaded && !force && Date.now() - loaded.at < 300_000) return loaded.voices;
    const voices = await readServerVoices(server, request, signal);
    if (JSON.stringify(await options.connection()) === key)
      loaded = { server: key, voices, at: Date.now() };
    return voices;
  }
  return {
    get configured() {
      return options.configured();
    },
    get voices() {
      return options.configured() ? (loaded?.voices ?? []) : [];
    },
    get defaultVoice() {
      return options.configured() ? loaded?.voices[0]?.id : undefined;
    },
    async refreshVoices(signal, force) {
      if (options.configured()) await load(await connection(signal), signal, force);
      else loaded = undefined;
    },
    async synthesize(text, signal, report, synthesis) {
      const server = await connection(signal);
      const id = synthesis?.voice ?? (await load(server, signal))[0].id;
      const voice = id.slice('voice-server:'.length);
      if (!id.startsWith('voice-server:') || !isServerVoiceName(voice))
        throw new SpeechProviderError('That voice is unavailable.');
      const started = Date.now();
      const usage: ProviderUsageEvent = {
        id: randomUUID(),
        provider: 'voice-server',
        category: 'agent',
        operation: 'synthesize',
        model: server.model || 'tts-1',
        status: 'failed',
        durationMs: 0,
        costUsd: null,
        pricing: 'unavailable',
      };
      try {
        const audio = await speak(server, voice, text, request, signal);
        signal?.throwIfAborted();
        usage.status = 'succeeded';
        return audio;
      } finally {
        if (signal?.aborted) usage.status = 'cancelled';
        usage.durationMs = Date.now() - started;
        report?.(usage);
      }
    },
  };
}
