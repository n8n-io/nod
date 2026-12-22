import type { Pool } from 'pg';
import type { MemoryCurator } from '../ports/memory-curator.ts';
import type { RuntimeContext } from '../ports/agent.ts';
import type { MemoryBrief, MemoryPrecheck } from '../ports/memory-recall.ts';
import type { MemoryNote } from '../shared/memory.ts';
import { extractEmails } from '../shared/text.ts';
import { createHistorySearch } from './history.ts';
import { unsafe } from './memory-tree.ts';
import type { MemoryService } from './memory.ts';

const stopwords = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'whose',
  'will',
  'would',
  'could',
  'should',
  'about',
  'into',
  'your',
  'our',
  'their',
  'there',
  'here',
  'been',
  'were',
  'was',
  'are',
  'is',
  'can',
  'did',
  'does',
  'not',
  'but',
  'you',
  'they',
  'them',
  'she',
  'her',
  'his',
  'him',
  'its',
  'just',
  'like',
  'more',
  'some',
  'than',
  'then',
  'very',
  'please',
  'thanks',
  'thank',
  'hello',
  'hey',
  'hi',
  'okay',
  'sure',
  'need',
  'want',
  'make',
  'know',
  'tell',
  'give',
  'take',
  'also',
  'still',
  'only',
]);

const greetingOnly =
  /^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening)|yo|sup|thanks|thank\s+you|ok|okay)[!.?\s]*$/i;
const aggregatePattern =
  /\b(?:how\s+many|total|sum|count|list\s+all|every|all\s+of|compare|comparison|between\s+\w+\s+and|since\s+\d{4}|how\s+much\s+(?:did|have))\b/i;
const personalizePattern =
  /\b(?:recommend|suggest|advice|advise|draft|write\s+(?:an?|the)|tone|style|prefer|preference)\b/i;
const actionOrSensitivePattern =
  /\b(?:send|email|mail|share|forward|message|slack|text|invite|schedule|reschedule|book|rsvp|confirm|cancel|pay|invoice|pickup|pick\s+up|school|custody|address|phone|deadline|meeting|call|trip|flight|client|doctor|family|kids|child)\b/i;
const anaphoraPattern =
  /\b(?:it|that|them|those|this|same|she|he|they|her|him|there|still|update|again|instead)\b/i;
const restrictionNotePattern =
  /\b(?:never|do\s+not|don't|cannot|can't|custody|confidential|private|secret|forbidden|restricted|not\s+allowed|no\s+longer|instead|moved|changed|cancelled|canceled|deadline|only|prefer|always)\b/i;
const personalChannelSlugs = new Set([
  'gmail',
  'googlecalendar',
  'slack',
  'googledrive',
  'googledocs',
  'googlesheets',
  'notion',
  'linear',
  'outlook',
  'microsoftteams',
  'notes',
  'messages',
  'whatsapp',
  'telegram',
]);
const cjkPattern = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function selectionText(value: string, limit: number) {
  if (value.length <= limit) return value;
  const marker = '\n[Middle of message omitted]\n';
  const first = Math.ceil((limit - marker.length) / 2);
  return `${value.slice(0, first)}${marker}${value.slice(-(limit - marker.length - first))}`;
}

function tokenize(text: string): string[] {
  return [...text.toLowerCase().matchAll(/[\p{L}\p{N}][\p{L}\p{N}_'-]*/gu)]
    .map((m) => m[0])
    .filter((token) => (token.length >= 3 || cjkPattern.test(token)) && !stopwords.has(token));
}

export function extractRecallEntities(text: string): string[] {
  const found = new Set<string>();
  for (const email of extractEmails(text)) {
    found.add(email);
  }
  for (const m of text.matchAll(
    /\b(?:[A-Z]{2,8}-\d[A-Z0-9-]{0,16}|#\d{2,8}|\d{4}-\d{2}-\d{2})\b/g,
  )) {
    found.add(m[0]);
  }
  for (const m of text.matchAll(/[$€£]\d[\d,.]*/g)) {
    found.add(m[0]);
  }
  for (const m of text.matchAll(/"([^"]{2,60})"/g)) {
    found.add(m[1].trim());
  }
  for (const m of text.matchAll(
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?\b/gi,
  )) {
    found.add(m[0]);
  }
  const sentenceStarts = new Set<number>([0]);
  for (const m of text.matchAll(/[.!?\n]+\s+/g)) {
    if (m.index !== undefined) sentenceStarts.add(m.index + m[0].length);
  }
  const leadingVerbs = new Set([
    'email',
    'send',
    'draft',
    'check',
    'post',
    'schedule',
    'reschedule',
    'book',
    'remind',
    'tell',
    'ask',
    'find',
    'show',
    'list',
    'update',
    'cancel',
    'share',
    'forward',
    'message',
    'reply',
    'confirm',
    'invite',
    'pay',
    'create',
    'write',
    'read',
    'open',
    'get',
    'set',
    'add',
    'remove',
    'delete',
    'note',
    'remember',
    'forget',
    'search',
    'look',
    'compare',
  ]);
  for (const m of text.matchAll(/\b[A-Z][a-z]{1,24}(?:\s+[A-Z][a-z]{1,24}){0,2}\b/g)) {
    const index = m.index ?? 0;
    let words = m[0].split(/\s+/);
    if (
      sentenceStarts.has(index) &&
      (stopwords.has(words[0].toLowerCase()) || leadingVerbs.has(words[0].toLowerCase()))
    ) {
      words = words.slice(1);
    }
    if (!words.length || words.every((w) => stopwords.has(w.toLowerCase()))) continue;
    found.add(words.join(' '));
  }
  return [...found].slice(0, 12);
}

export function compileRecallPlan(
  prompt: string,
  recentUserMessages: Array<{ text: string }>,
): {
  mode: 'personalize' | 'recall' | 'aggregate';
  entities: string[];
  keywords: string[];
  queries: string[];
  updateQuery: string;
} {
  const mode = aggregatePattern.test(prompt)
    ? 'aggregate'
    : personalizePattern.test(prompt)
      ? 'personalize'
      : 'recall';
  const entities = extractRecallEntities(prompt);
  const keywords = [...new Set(tokenize(prompt))].slice(0, 16);
  const primary = prompt.trim().slice(0, 4000);
  const queries: string[] = [];
  const pushQuery = (q: string) => {
    const clean = q.trim().slice(0, 200);
    if (!clean) return;
    if (!queries.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      queries.push(clean);
    }
  };
  pushQuery(primary);
  const entityQuery = entities.slice(0, 6).join(' ');
  if (entityQuery) pushQuery(entityQuery);
  if (actionOrSensitivePattern.test(prompt) && (entities.length || keywords.length)) {
    const anchor = (entities.length ? entities.slice(0, 4) : keywords.slice(0, 4)).join(' ');
    pushQuery(`${anchor} updated moved cancelled deadline restriction custody confidential share`);
  }
  if ((prompt.length < 90 || anaphoraPattern.test(prompt)) && recentUserMessages.length) {
    const recentTerms = [
      ...new Set(
        recentUserMessages
          .slice(-2)
          .flatMap((m) => [...extractRecallEntities(m.text), ...tokenize(m.text).slice(0, 6)]),
      ),
    ].slice(0, 8);
    if (recentTerms.length) pushQuery(`${keywords.slice(0, 4).join(' ')} ${recentTerms.join(' ')}`);
  }
  const updateQuery = (entityQuery || keywords.slice(0, 6).join(' ') || primary).slice(0, 200);
  return {
    mode,
    entities,
    keywords,
    queries: queries.slice(0, 4),
    updateQuery,
  };
}

export function scoreNotesDeterministic(
  notes: MemoryNote[],
  entities: string[],
  keywords: string[],
  mode: 'personalize' | 'recall' | 'aggregate',
): MemoryNote[] {
  const lowerEntities = entities.map((e) => e.toLowerCase());
  const limit = mode === 'aggregate' ? 100 : 12;
  const scored = notes
    .map((note) => {
      const lowerText = note.text.toLowerCase();
      const lowerPath = note.path.toLowerCase();
      const noteTokens = new Set(tokenize(`${note.path} ${note.text}`));
      const factEntities = (note.fact?.entities ?? []).map((e) => e.toLowerCase());
      let score = 0;
      let entityHit = false;
      for (const entity of lowerEntities) {
        if (lowerText.includes(entity) || lowerPath.includes(entity)) {
          score += 6;
          entityHit = true;
        }
        if (factEntities.some((fe) => fe.includes(entity) || entity.includes(fe))) {
          score += 5;
          entityHit = true;
        }
      }
      if (note.fact?.occurredOn && lowerEntities.some((e) => e.includes(note.fact!.occurredOn!))) {
        score += 4;
      }
      let keywordHits = 0;
      for (const kw of keywords) {
        if (noteTokens.has(kw)) {
          score += 2;
          keywordHits++;
        } else if (kw.length > 3 && [...noteTokens].some((t) => t.startsWith(kw))) {
          score += 1;
          keywordHits++;
        }
      }
      if ((entityHit || keywordHits > 0) && restrictionNotePattern.test(note.text)) {
        score += 4;
      }
      if (
        mode === 'personalize' &&
        (note.path.startsWith('preferences/') || note.path.startsWith('lessons/'))
      ) {
        score += keywordHits > 0 || entityHit ? 3 : 1;
      }
      if (note.status === 'stated' && score > 0) score += 1;
      return { note, score };
    })
    .filter((item) => item.score > 0)
    .toSorted((a, b) => b.score - a.score || b.note.updated.localeCompare(a.note.updated))
    .slice(0, limit)
    .map(({ note }) => note);
  return scored;
}

export function buildCrossChannelPrecheck(
  context: Pick<RuntimeContext, 'prompt' | 'connectedApps' | 'mcpServers'>,
  entities: string[],
): MemoryPrecheck | undefined {
  const prompt = context.prompt.trim();
  if (!prompt || greetingOnly.test(prompt)) return undefined;
  const channels = new Set<string>();
  for (const app of context.connectedApps ?? []) {
    if (app.status && app.status !== 'connected') continue;
    const slug = app.slug.toLowerCase();
    if (personalChannelSlugs.has(slug)) channels.add(slug);
  }
  for (const server of context.mcpServers ?? []) {
    const name = server.name.toLowerCase();
    for (const slug of personalChannelSlugs) {
      if (name.includes(slug)) channels.add(slug);
    }
  }
  if (channels.size < 2) return undefined;
  if (!entities.length && !actionOrSensitivePattern.test(prompt)) return undefined;
  return {
    entities: entities.slice(0, 8),
    channels: [...channels].sort(),
    checkFor: [
      'newer updates or superseded deadlines across channels',
      'privacy, custody, confidentiality or do-not-share restrictions',
      'conflicting commitments, preferences or recipient changes',
    ],
  };
}

export function createMemoryRecall(options: {
  pool: Pick<Pool, 'query'>;
  ownerId: string;
  memory: MemoryService;
  curator?: MemoryCurator;
}) {
  const search = createHistorySearch({
    pool: options.pool,
    ownerId: options.ownerId,
    standing: true,
    includeTurns: false,
  });

  async function prepareDeterministic(
    context: RuntimeContext,
    notes: MemoryNote[],
    recent: Array<{ text: string }>,
  ): Promise<MemoryBrief | undefined> {
    const { signal } = context;
    const plan = compileRecallPlan(context.prompt, recent);
    const precheck = buildCrossChannelPrecheck(context, plan.entities);
    if (!plan.keywords.length && !plan.entities.length && !notes.length && !precheck) return;
    const facts = scoreNotesDeterministic(notes, plan.entities, plan.keywords, plan.mode).map(
      (note) => ({
        ...note,
        sources: note.sources.map(({ quote, ...source }) => ({
          ...source,
          text: quote ?? null,
        })),
      }),
    );
    const fused = new Map<
      string,
      {
        message: MemoryBrief['messages'][number];
        score: number;
      }
    >();
    const searches: MemoryBrief['searches'] = [];
    let truncated = false;
    const maxMessages = plan.mode === 'aggregate' ? 100 : 30;
    const lowerEntities = plan.entities.map((e) => e.toLowerCase());

    const ingest = (
      query: string,
      result: Awaited<ReturnType<typeof search>>,
      isUpdateCheck: boolean,
      rankOffset = 0,
    ) => {
      result.messages.forEach((message, rank) => {
        if (message.id === context.currentMessageId || unsafe(message.text)) return;
        if (plan.mode === 'personalize' && message.role !== 'user') return;
        const effectiveRank = rankOffset + rank;
        const rrf = 1 / (60 + effectiveRank + 1);
        const recencyBoost = isUpdateCheck ? 0.015 + 1 / (40 + effectiveRank + 1) : 0;
        const lower = message.text.toLowerCase();
        const entityBoost = lowerEntities.some((e) => lower.includes(e)) ? 0.01 : 0;
        const existing = fused.get(message.id);
        if (existing) {
          existing.score += rrf + recencyBoost;
          if (isUpdateCheck) existing.message.updateCheck = true;
          return;
        }
        const occurredAt = message.created_at.toISOString();
        fused.set(message.id, {
          score: rrf + recencyBoost + entityBoost,
          message: {
            id: message.id,
            role: message.role,
            text: message.text.slice(0, 1200),
            at: occurredAt,
            occurredAt,
            ...(isUpdateCheck ? { updateCheck: true } : {}),
            shortened: message.shortened || message.text.length > 1200,
            ...(message.chat ? { chat: message.chat } : {}),
          },
        });
      });
      const searchKey = isUpdateCheck ? `[newest] ${query}` : query;
      const existingSearch = searches.find((item) => item.query === searchKey);
      if (existingSearch) {
        existingSearch.totalMatches = result.totalMatches;
        existingSearch.complete = result.complete;
        existingSearch.nextCursor = result.nextCursor;
      } else {
        searches.push({
          query: searchKey,
          totalMatches: result.totalMatches,
          complete: result.complete,
          nextCursor: result.nextCursor,
        });
      }
    };

    if (plan.queries.length && !greetingOnly.test(context.prompt.trim())) {
      signal.throwIfAborted();
      const [relevanceResults, updateResult] = await Promise.all([
        Promise.all(plan.queries.map((query) => search({ query, order: 'relevance' }))),
        plan.updateQuery
          ? search({ query: plan.updateQuery, order: 'newest' })
          : Promise.resolve(undefined),
      ]);
      for (let i = 0; i < plan.queries.length; i++) {
        ingest(plan.queries[i], relevanceResults[i], false);
      }
      if (updateResult) {
        ingest(plan.updateQuery, updateResult, true);
      }
      if (plan.mode === 'aggregate' && fused.size < maxMessages) {
        const nextPages = relevanceResults
          .map((res, i) => ({
            query: plan.queries[i],
            cursor: res.nextCursor,
            rankOffset: res.messages.length,
          }))
          .filter((item): item is { query: string; cursor: string; rankOffset: number } =>
            Boolean(item.cursor),
          )
          .slice(0, 3);
        if (nextPages.length) {
          signal.throwIfAborted();
          const page2 = await Promise.all(
            nextPages.map(({ query, cursor }) => search({ query, cursor, order: 'relevance' })),
          );
          for (let i = 0; i < nextPages.length; i++) {
            ingest(nextPages[i].query, page2[i], false, nextPages[i].rankOffset);
          }
        }
      }
    }

    const sorted = [...fused.values()].toSorted(
      (a, b) => b.score - a.score || b.message.at.localeCompare(a.message.at),
    );
    if (sorted.length > maxMessages) truncated = true;
    const candidates = sorted.slice(0, maxMessages).map((item) => item.message);
    if (!facts.length && !candidates.length && !precheck) return;
    signal.throwIfAborted();
    return {
      mode: plan.mode,
      facts,
      messages: candidates,
      searches,
      ...(precheck ? { precheck } : {}),
      truncated,
    };
  }

  async function prepare(
    context: RuntimeContext,
    _canContinue: () => boolean = () => true,
  ): Promise<MemoryBrief | undefined> {
    if (
      !context.prompt.trim() ||
      context.proactivity ||
      (context.background && !context.taskContext)
    )
      return;
    const view = await options.memory.view();
    const today = new Date().toISOString().slice(0, 10);
    const notes = view.notes.filter(
      (note) => (!note.expires || note.expires >= today) && !unsafe(note.text),
    );
    const recent = context.history
      .filter((message) => message.role === 'user' && !unsafe(message.text))
      .slice(-6)
      .map((message) => {
        const bounded = { ...message, text: selectionText(message.text, 1_200) };
        delete bounded.audioCaption;
        return bounded;
      });
    return prepareDeterministic(context, notes, recent);
  }

  return { prepare };
}
