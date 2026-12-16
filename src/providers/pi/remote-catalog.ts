import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Api, Model } from '@earendil-works/pi-ai';
import { z } from 'zod';
import { nodFetch } from '../attribution.ts';

const DEFAULT_BASE_URL = 'https://pi.dev';
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 8_000;
const CACHE_VERSION = 1;

const costTierSchema = z.object({
  inputTokensAbove: z.number().positive(),
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
});

const costSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
  tiers: z.array(costTierSchema).optional(),
});

const remoteModelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  api: z.string().min(1),
  provider: z.string().min(1),
  baseUrl: z.union([z.literal(''), z.string().url()]),
  reasoning: z.boolean(),
  input: z.array(z.enum(['text', 'image'])).min(1),
  cost: costSchema,
  contextWindow: z.number().int().positive(),
  maxTokens: z.number().int().positive(),
  compat: z.record(z.string(), z.unknown()).optional(),
  thinkingLevelMap: z.record(z.string(), z.string().nullable()).optional(),
  promptCache: z.record(z.string(), z.unknown()).optional(),
  samplingParams: z.record(z.string(), z.unknown()).optional(),
  samplingParamsByThinkingLevel: z.record(z.string(), z.unknown()).optional(),
  inputLimits: z.record(z.string(), z.unknown()).optional(),
  type: z.string().optional(),
});

type CacheEntry = {
  fetchedAt: number;
  etag?: string;
  models: Model<Api>[];
};

type CacheFile = {
  version: number;
  providers: Record<string, CacheEntry>;
};

export type RemoteCatalogOptions = {
  baseUrl?: string;
  cacheFile?: string;
  maxAgeMs?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
};

export type RemoteCatalog = {
  load(
    provider: string,
    bundled: readonly Model<Api>[],
    options?: { force?: boolean },
  ): Promise<Model<Api>[]>;
};

function originOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function parseRemoteModels(
  provider: string,
  raw: unknown,
  bundled: readonly Model<Api>[],
): Model<Api>[] {
  if (!Array.isArray(raw) || bundled.length === 0) return [];
  const trustedApis = new Set(bundled.map((model) => model.api));
  const allowsEmptyBaseUrl = bundled.some((model) => model.baseUrl === '');
  const trustedOrigins = new Set(
    bundled.map((model) => originOf(model.baseUrl)).filter((origin): origin is string => !!origin),
  );
  if (trustedApis.size === 0 || (!allowsEmptyBaseUrl && trustedOrigins.size === 0)) return [];

  const parsed: Model<Api>[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const result = remoteModelSchema.safeParse(item);
    if (!result.success) continue;
    const entry = result.data;
    if (entry.type && entry.type !== 'chat') continue;
    if (entry.provider !== provider) continue;
    if (!trustedApis.has(entry.api as Api)) continue;
    if (entry.baseUrl === '') {
      if (!allowsEmptyBaseUrl) continue;
    } else {
      const origin = originOf(entry.baseUrl);
      if (!origin || !trustedOrigins.has(origin)) continue;
    }
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);

    const model: Record<string, unknown> = {
      id: entry.id,
      name: entry.name,
      api: entry.api,
      provider: entry.provider,
      baseUrl: entry.baseUrl,
      reasoning: entry.reasoning,
      input: entry.input,
      cost: entry.cost,
      contextWindow: entry.contextWindow,
      maxTokens: entry.maxTokens,
    };
    if (entry.compat !== undefined) model.compat = entry.compat;
    if (entry.thinkingLevelMap !== undefined) model.thinkingLevelMap = entry.thinkingLevelMap;
    if (entry.promptCache !== undefined) model.promptCache = entry.promptCache;
    if (entry.samplingParams !== undefined) model.samplingParams = entry.samplingParams;
    if (entry.samplingParamsByThinkingLevel !== undefined)
      model.samplingParamsByThinkingLevel = entry.samplingParamsByThinkingLevel;
    if (entry.inputLimits !== undefined) model.inputLimits = entry.inputLimits;
    parsed.push(model as unknown as Model<Api>);
  }
  return parsed;
}

export function mergeRemoteModels(
  bundled: readonly Model<Api>[],
  remote: readonly Model<Api>[],
): Model<Api>[] {
  if (remote.length === 0) return [...bundled];
  const merged = new Map<string, Model<Api>>();
  for (const model of bundled) merged.set(model.id, model);
  for (const model of remote) merged.set(model.id, model);
  return [...merged.values()];
}

async function readCacheFile(cacheFile: string): Promise<CacheFile> {
  try {
    const raw = JSON.parse(await readFile(cacheFile, 'utf8')) as unknown;
    if (
      raw &&
      typeof raw === 'object' &&
      (raw as CacheFile).version === CACHE_VERSION &&
      (raw as CacheFile).providers &&
      typeof (raw as CacheFile).providers === 'object'
    ) {
      return {
        version: CACHE_VERSION,
        providers: { ...(raw as CacheFile).providers },
      };
    }
  } catch {}
  return { version: CACHE_VERSION, providers: {} };
}

async function writeCacheFile(cacheFile: string, data: CacheFile): Promise<void> {
  await mkdir(dirname(cacheFile), { recursive: true });
  const tempFile = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempFile, JSON.stringify(data), 'utf8');
  await rename(tempFile, cacheFile);
}

export function createRemoteCatalog(options: RemoteCatalogOptions = {}): RemoteCatalog {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const request = options.fetch ?? nodFetch;
  const now = options.now ?? Date.now;
  const cacheFile = options.cacheFile;

  const memory = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<Model<Api>[]>>();
  let diskLoaded = false;
  let diskWrite: Promise<void> = Promise.resolve();

  async function ensureDiskLoaded(): Promise<void> {
    if (diskLoaded || !cacheFile) return;
    diskLoaded = true;
    const loaded = await readCacheFile(cacheFile);
    for (const [provider, entry] of Object.entries(loaded.providers)) {
      if (entry && typeof entry.fetchedAt === 'number' && Array.isArray(entry.models)) {
        if (!memory.has(provider)) memory.set(provider, entry);
      }
    }
  }

  function persist(provider: string, entry: CacheEntry): Promise<void> {
    if (!cacheFile) return Promise.resolve();
    diskWrite = diskWrite
      .catch(() => undefined)
      .then(async () => {
        const current = await readCacheFile(cacheFile);
        current.providers[provider] = entry;
        await writeCacheFile(cacheFile, current);
      })
      .catch(() => undefined);
    return diskWrite;
  }

  async function fetchProvider(
    provider: string,
    bundled: readonly Model<Api>[],
    previous?: CacheEntry,
  ): Promise<Model<Api>[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = { accept: 'application/json' };
    if (previous?.etag) headers['if-none-match'] = previous.etag;
    try {
      const response = await request(
        `${baseUrl}/api/models/providers/${encodeURIComponent(provider)}?types=chat`,
        { headers, signal: controller.signal },
      );
      if (response.status === 304 && previous) {
        const refreshed: CacheEntry = {
          fetchedAt: now(),
          etag: response.headers.get('etag') ?? previous.etag,
          models: parseRemoteModels(provider, previous.models, bundled),
        };
        memory.set(provider, refreshed);
        await persist(provider, refreshed);
        return refreshed.models;
      }
      if (!response.ok)
        return previous ? parseRemoteModels(provider, previous.models, bundled) : [];
      const payload = (await response.json()) as unknown;
      const models = parseRemoteModels(provider, payload, bundled);
      if (models.length === 0) {
        return previous ? parseRemoteModels(provider, previous.models, bundled) : [];
      }
      const entry: CacheEntry = {
        fetchedAt: now(),
        etag: response.headers.get('etag') ?? undefined,
        models,
      };
      memory.set(provider, entry);
      await persist(provider, entry);
      return models;
    } catch {
      return previous ? parseRemoteModels(provider, previous.models, bundled) : [];
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async load(provider, bundled, loadOptions) {
      if (bundled.length === 0) return [];
      await ensureDiskLoaded();
      const cached = memory.get(provider);
      const force = loadOptions?.force === true;
      if (!force && cached && now() - cached.fetchedAt < maxAgeMs) {
        return parseRemoteModels(provider, cached.models, bundled);
      }
      const existing = inflight.get(provider);
      if (existing) return existing;
      const run = fetchProvider(provider, bundled, cached).finally(() => {
        if (inflight.get(provider) === run) inflight.delete(provider);
      });
      inflight.set(provider, run);
      return run;
    },
  };
}
