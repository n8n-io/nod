import type { FlightSearch } from '../ports/flights.ts';
import type { Presentation } from '../shared/presentation.ts';
import { appPages } from '../shared/app-links.ts';
import { isQuietReply } from '../shared/quiet-reply.ts';
import { splitQuestion } from '../shared/answer-choices.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type {
  Agent,
  AgentEvent,
  AgentImage,
  AgentSession,
  AgentSessionOptions,
  AgentTool,
  BrowserStep,
  Documentation,
  ModelFailure,
  RuntimeContext,
  RuntimeObservation,
  RuntimeResult,
  SkillLibrary,
} from '../ports/agent.ts';
import {
  appConfirmation,
  ContextLimitError,
  ModelRequestError,
  OutputLimitError,
} from '../ports/agent.ts';
import type { Computer, Workspace } from '../ports/computer.ts';
import {
  integrationResultSucceeded,
  ScheduledAppReadError,
  ScheduledEmailError,
  sendsEmail,
} from '../ports/integrations.ts';
import { threadIdentity } from '../ports/thread-identity.ts';
import {
  compactHistory,
  compactMemory,
  forgetSentMemory,
  prepareSentMemory,
  compactOwnerContext,
  firstInstruction,
  helperPrompt,
  languageInstruction,
  observerInstruction,
  observerGuide,
  scheduledInstruction,
  ownerContext,
  steeredInstruction,
  systemPrompt,
  type SentMemoryStore,
} from './prompt.ts';
import { currentUserTime } from './time-context.ts';
import { connectedTools, mcpToolNames } from './tools.ts';
import type { ReplyDelivery, Turn } from './turn.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { MemoryBrief } from '../ports/memory-recall.ts';
import { delimit } from './untrusted.ts';
import {
  classifyToolFailure,
  toolProgress,
  maxChildSteps,
  childTimeoutMs,
  inlineChars,
  imageBudget,
  confirmationNotice,
  dollars,
  webTarget,
  textResult,
  withFolders,
  untilAborted,
} from './turn-tools.ts';
import { bindTools, runHelper } from './tool-binding.ts';
import { appNames } from './app-names.ts';
import { turnAttachments } from './turn-attachments.ts';
import { turnGuard } from './turn-guard.ts';
import { turnState } from './turn-state.ts';

export { classifyToolFailure, webTarget };

const admissions = new AsyncLocalStorage<{
  asked: boolean;
  admit(asks: boolean, read?: boolean): Promise<void>;
}>();
const nestedCalls = new AsyncLocalStorage<boolean>();

export function createAgentRuntime(dependencies: {
  agent: Agent;
  computer: Computer;
  workspace: Workspace;
  skills?: SkillLibrary;
  documentation?: Documentation;
  flights?: FlightSearch;
  redactError?(text: string): string;
  redactCommand?(text: string): string;
  observe?(turnId: string, event: RuntimeObservation): void;
  keepWarm?(threadId: string): Promise<boolean>;
  prepareMemory?(
    context: RuntimeContext,
    execution: ExecutionScope & { onEvent(event: AgentEvent): void },
    canContinue: () => boolean,
  ): Promise<MemoryBrief | undefined>;
  withExecution?<T>(
    execution: ExecutionScope & { onEvent(event: AgentEvent): void },
    work: () => T,
  ): T;
  analyzeImages?(
    images: AgentImage[],
    request: string,
    signal: AbortSignal,
    execution: ExecutionScope & { onEvent(event: AgentEvent): void },
  ): Promise<string | undefined>;
}) {
  const { agent, computer, skills } = dependencies;
  const activeTurns = new Map<string, { abort(): void; done: Promise<void> }>();
  const sentMemory: SentMemoryStore = new Map();
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const completedDisposals = new Set<string>();

  async function runTurn(input: RuntimeContext): Promise<RuntimeResult> {
    if (disposed) throw new Error('The runtime has stopped.');
    threadIdentity(input.threadId);
    if (activeTurns.has(input.turnId)) throw new Error('This turn is already active.');
    const lifecycle = new AbortController();
    const context = { ...input, signal: AbortSignal.any([input.signal, lifecycle.signal]) };
    const { signal, threadId } = context;
    const sessionId = threadIdentity(context.sessionId);
    const browserId = sessionId;
    const execution: ExecutionScope = {
      threadId,
      sessionId,
      turnId: context.turnId,
      runId: context.turnId,
      browserId,
    };
    let finished!: () => void;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const state = turnState();
    let browsed = false;
    let session: AgentSession | undefined;
    let status: RuntimeResult['status'] = 'succeeded';
    let waitingForUser = false;
    let waitingFor: RuntimeResult['waitingFor'];
    let waitingMessage: string | undefined;
    let answerChoices: RuntimeResult['answerChoices'];
    const sites = new Map<string, string>();
    let stopped = false;
    let modelError: string | undefined;
    let contextExhausted = false;
    let modelFailure: ModelFailure | undefined;
    let modelIncomplete: 'output' | 'context' | undefined;
    let appReadSucceeded = false;
    let appActed = false;
    const appOutages = new Map<string, string>();
    const failedEmails = new Map<string, { unsent: boolean; reason: string }>();
    const scheduleBlocked = () =>
      state.scheduledReadFailure ??
      (appReadSucceeded ? undefined : (state.appReadFailure ?? state.appSearchFailure));
    const progress = toolProgress();
    let completed = false;
    let lastReply = '';
    let lastReplyTo: string | null | undefined;
    let lastPresentation = '';
    let fallbackNoted: string | undefined;
    let checkInSpent = context.checkIn?.spentUsd ?? 0;
    let checkInPlan = context.checkIn?.planUsd ?? 0;
    let checkInStrikes = 0;
    let checkInStopped = false;
    const overBudget = () =>
      context.checkIn !== undefined && checkInSpent >= context.checkIn.budgetUsd;
    const isProgressEvent = (event: AgentEvent) =>
      event.type === 'provider_usage'
        ? event.usage.operation === 'compaction'
        : event.type !== 'model_usage' && event.type !== 'error';
    const countUsage = (event: AgentEvent) => {
      if (isProgressEvent(event)) context.progress?.();
      const usage =
        event.type === 'model_usage'
          ? event
          : event.type === 'provider_usage'
            ? event.usage
            : undefined;
      if (usage) {
        checkInSpent += usage.costUsd ?? usage.estimateUsd ?? 0;
        if (usage.costUsd == null) checkInPlan += usage.estimateUsd ?? 0;
      }
    };
    const checkInUsed = () => {
      const plan = Math.min(checkInPlan, checkInSpent);
      if (plan < 0.005) return dollars(checkInSpent);
      return checkInSpent - plan < 0.005
        ? `${dollars(checkInSpent)} of ChatGPT plan usage at API prices`
        : `${dollars(checkInSpent)} (${dollars(plan)} of it ChatGPT plan usage at API prices)`;
    };
    let pendingReplies = Promise.resolve();
    const persistedStreams = new Set<string>();
    let streamId: string | undefined;
    let bufferedText = '';
    let streamedText = '';
    let streamSubmitted = false;
    let speakNext = !context.taskContext;
    let owedRefused = false;
    let spoke = false;
    let waitingReplyTo: string | undefined;
    let waitingPresentation: Presentation | undefined;
    let answered = false;
    let requestRevision = 0;
    const activeToolCalls = new Set<Promise<unknown>>();
    const observe = (event: RuntimeObservation) => {
      if (signal.aborted && !(event.type === 'tool_end' && event.status === 'cancelled')) return;
      try {
        dependencies.observe?.(context.turnId, event);
      } catch {}
    };
    const children = new Set<AgentSession>();
    const abortSession = () => {
      for (const child of [session, ...children])
        void Promise.resolve()
          .then(() => child?.abort())
          .catch(() => {});
    };
    const abort = () => {
      stopped = true;
      lifecycle.abort();
      abortSession();
    };
    activeTurns.set(context.turnId, { abort, done });
    signal.addEventListener('abort', abort, { once: true });

    const coordinator = !context.taskContext && !context.background && !context.proactivity;
    let finalText = '';
    let scheduleObserved = false;
    let screened = false;
    const speaks = !context.proactivity && (!context.background || Boolean(context.taskContext));
    const isPlaceholder = (value: string) =>
      Boolean(context.scheduledRun) && !/[\p{L}\p{N}]/u.test(stripToolMarkup(value));
    const isQuietNudgeReply = (value: string) => {
      if (isQuietReply(value)) return true;
      const trimmed = value.trim();
      return (
        trimmed.length <= 160 &&
        !/[\r\n]/.test(trimmed) &&
        /^(?:there\s+(?:is|are)\s+)?(?:nothing(?:\s+(?:new|urgent|notable|important))?\s+to\s+(?:send|report|share|deliver|flag|alert|message|notify)|no\s+(?:new\s+)?(?:updates?|alerts?|changes?|messages?|items?|results?)(?:\s+to\s+(?:send|report|share|deliver))?|stay(?:ing)?\s+(?:quiet|silent)|no\s+(?:message|reply|alert|action)\s+(?:is\s+)?(?:needed|required|necessary)|nothing\s+(?:has\s+)?changed)(?:\s+(?:right\s+now|at\s+this\s+time|this\s+time|today|for\s+now|yet))?[.!]?$/i.test(
          trimmed,
        )
      );
    };
    const stripToolMarkup = (text: string) =>
      text
        .replace(
          /(`+|~{3,})[\s\S]*?(?:\1|$)|<((?:antml:)?(?:invoke|function_calls))\b[^<>\r\n]*>[\s\S]*?<\/\2>|(?:<(?:antml:)?(?:function_calls|(?:invoke|parameter) name="[^"<>\r\n]+")>\s*)+$/g,
          (match, code) => (code ? match : ''),
        )
        .replace(/[\u200b\ufeff]+$/g, '')
        .trim();
    const words = (text: string) => new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);
    const restates = (text: string, earlier: string) => {
      if (text === earlier) return true;
      if (!earlier) return false;
      const lower = (set: Set<string>) => new Set([...set].map((word) => word.toLowerCase()));
      const [a, b] = [lower(words(text)), lower(words(earlier))];
      if (a.size < 6 || !b.size) return false;
      for (const word of a) if (!b.has(word)) return false;
      return true;
    };
    const deliverReply = async (
      text: string,
      id?: string,
      replyToMessageId?: string | null,
      presentation?: Presentation,
      handoff?: boolean,
    ): Promise<ReplyDelivery> => {
      signal.throwIfAborted();
      const trimmed = stripToolMarkup(text);
      const visual = presentation ? JSON.stringify(presentation) : '';
      const outcome: ReplyDelivery['presentation'] = presentation ? 'original' : 'none';
      const sameTarget = !replyToMessageId || !lastReplyTo || replyToMessageId === lastReplyTo;
      if (trimmed && !visual && isPlaceholder(trimmed))
        return { delivered: false, presentation: outcome, withheld: true };
      if (
        (!trimmed && !visual) ||
        (sameTarget && restates(trimmed, lastReply) && (!visual || visual === lastPresentation))
      )
        return { delivered: false, presentation: outcome };
      if (handoff) await context.reply(trimmed, id, replyToMessageId, presentation, true);
      else await context.reply(trimmed, id, replyToMessageId, presentation);
      lastPresentation = visual;
      lastReplyTo = replyToMessageId;
      if (id) persistedStreams.add(id);
      lastReply = trimmed;
      return { delivered: true, presentation: outcome };
    };
    const answerFirst = (question = false) => {
      if (!state.owed.length || owedRefused || !speaks) return;
      owedRefused = true;
      throw new Error(
        `Not run, and no question was asked: the owner's latest messages have no answer yet. ${question ? 'Answer anything else they asked first with send_message (or one short lead line before the question), keep the question short, and call this again. If the question is all they need, call it again unchanged' : 'Answer them in text now, then call this again'}.`,
      );
    };
    let unreadRefused = -1;
    const unread = async () =>
      speaks && Boolean(context.hasQueuedMessages) && (await context.hasQueuedMessages!());
    const readFirst = async () => {
      if (unreadRefused === requestRevision || !(await unread())) return;
      unreadRefused = requestRevision;
      throw new Error(
        'Not run, and no question was asked: the owner sent new messages you have not read yet. They follow this result; read them, then ask only if you still need to.',
      );
    };
    let handoffBrowserId: string | undefined;
    const pause: Turn['pause'] = async (reason, message, choices, options) => {
      if (reason === 'question') {
        if (!splitQuestion(message ?? '').lead) answerFirst(true);
        await readFirst();
      }
      if (browsed) {
        const hold = computer.hold(browserId, true);
        if (reason === 'browser') await hold;
        else await hold.catch(() => {});
      }
      status = reason === 'credentials' ? 'waiting_credentials' : 'waiting_user';
      waitingFor = reason === 'browser' ? 'question' : reason;
      waitingMessage = message;
      waitingReplyTo = reason === 'question' ? options?.replyToMessageId : undefined;
      waitingPresentation = reason === 'question' ? options?.presentation : undefined;
      answerChoices = reason === 'question' ? choices : undefined;
      if (reason === 'browser') handoffBrowserId = browserId;
      stopped = true;
      abortSession();
    };
    const confirm = async (result: unknown) => {
      if (!(result && typeof result === 'object' && appConfirmation in result)) return result;
      const gate = admissions.getStore();
      if (gate) gate.asked = true;
      await pause('approval');
      return confirmationNotice;
    };

    const flushText = () => {
      if (bufferedText && !stopped && speaks) {
        if (
          (speakNext || state.owed.length) &&
          (state.taskStartRevision !== requestRevision || state.owed.length)
        )
          context.delta(bufferedText, (streamId ??= randomUUID()));
        streamedText += bufferedText;
      }
      bufferedText = '';
    };
    const queueStreamReply = (text: string, id: string) => {
      streamSubmitted = true;
      if (!context.taskContext) {
        spoke = true;
      }
      pendingReplies = pendingReplies
        .then(async () => {
          await deliverReply(text, id);
        })
        .finally(() => {
          if (!persistedStreams.delete(id)) context.delta('', id, true);
        });
      void pendingReplies.catch(() => {});
    };
    const completeStream = () => {
      flushText();
      if (streamId && speaks && !streamSubmitted) context.delta('', streamId, true);
      streamId = undefined;
      streamedText = '';
      streamSubmitted = false;
    };

    const spill = async (text: string) => {
      if (text.length <= inlineChars) return text;
      if (dependencies.workspace.available?.() === false) return text.slice(0, inlineChars);
      const name = `${randomUUID()}-error.txt`;
      try {
        await dependencies.workspace.writeArtifact(threadId, name, Buffer.from(text), signal);
        return `${text.slice(0, 2000)}\nThe full error is saved in the workspace file ${context.taskContext || context.bot ? `/workspace/${threadId}/${name}` : name}. Read it there.`;
      } catch {
        return text.slice(0, inlineChars);
      }
    };
    const assertActive = () => {
      signal.throwIfAborted();
      if (stopped || status !== 'succeeded') throw new Error('This execution segment has stopped.');
      if (state.finalDelivered) throw new Error('The final answer is already delivered.');
    };
    const catalog = mcpToolNames(context.mcpServers ?? []);
    const { learnComputerApps, appName } = appNames({ context, catalog });
    const guard = turnGuard({
      state,
      context,
      dependencies,
      skills,
      execution,
      progress,
      coordinator,
      signal,
      sites,
      failedEmails,
      activeToolCalls,
      nestedCalls,
      requestRevision: () => requestRevision,
      stopped: () => stopped,
      status: () => status,
      pendingReplies: () => pendingReplies,
      checkInPlan: () => checkInPlan,
      assertActive,
      overBudget,
      scheduleBlocked,
      spill,
      observe,
      appName,
      learnComputerApps,
    });
    try {
      signal.throwIfAborted();
      const screenSources = () =>
        context.proactivity?.screen?.(
          {
            notificationRule: context.notificationRule ?? null,
            rules: context.rules ?? null,
            memory: context.memory ?? '',
            timeZone: context.timeZone ?? null,
          },
          signal,
          () => !overBudget(),
        );
      const screening = await untilAborted(
        Promise.resolve(
          dependencies.withExecution
            ? dependencies.withExecution({ ...execution, onEvent: countUsage }, screenSources)
            : screenSources(),
        ),
        signal,
      );
      const sourceReads = Array.isArray(screening)
        ? delimit('read_source', textResult(screening))
            .content.map((part) => (part.type === 'text' ? part.text : ''))
            .join('\n')
        : undefined;
      if (screening === true) {
        await context.emit('source_screened', '', { execution });
        completed = screened = true;
        return { status };
      }
      if (dependencies.prepareMemory && !overBudget() && !context.spendingLimitReached) {
        context.memoryBrief = await untilAborted(
          dependencies.prepareMemory(
            context,
            { ...execution, onEvent: countUsage },
            () => !stopped && !overBudget(),
          ),
          signal,
        );
        signal.throwIfAborted();
        if (overBudget())
          throw new Error(
            `This work has used ${checkInUsed()}, past the ${dollars(context.checkIn!.budgetUsd)} check-in. Reply to keep going.`,
          );
      }
      await mkdir(context.workspacePath, { recursive: true, mode: 0o700 });
      const rootWorkspace = dependencies.workspace.open(context);
      let workspace = rootWorkspace;
      if (context.taskContext) {
        const path = `${rootWorkspace.path}/tasks/${context.taskContext.id}`;
        workspace = withFolders(rootWorkspace, path, [
          `${path}/drafts`,
          `${path}/outputs`,
          `${rootWorkspace.path}/shared`,
        ]);
      }
      const browser: Computer = {
        ...computer,
        act: (id, action, actionSignal) =>
          computer.act(
            id,
            { ...action, timeZone: context.timeZone, locale: context.locale },
            actionSignal,
          ),
      };
      let decided = Promise.resolve(false);
      const admission = () => {
        const earlier = decided;
        let decide!: (asks: boolean) => void;
        const own = new Promise<boolean>((resolve) => {
          decide = resolve;
        });
        decided = Promise.all([earlier, own]).then(([before, asks]) => before || asks);
        const gate = {
          asked: false,
          admit: async (asks: boolean, read = false) => {
            if (asks) {
              answerFirst();
              await readFirst();
            }
            if (!asks) decide(false);
            if (!read && (await earlier))
              throw new Error(
                "Not run, and no question was asked for it: an earlier call in this step is waiting for the owner's answer. Call it again after they answer.",
              );
          },
        };
        return { gate, settle: () => decide(gate.asked) };
      };
      const sandboxTool =
        (source: ExecutionScope, cwd: string, tracker = progress): AgentSessionOptions['runTool'] =>
        (name, params, run, options) => {
          const admitted = name === 'bash' ? admission() : undefined;
          const pending = guard(
            name,
            params,
            async () => {
              if (!admitted) return run();
              await admitted.gate.admit(false);
              assertActive();
              const input = params as { command?: unknown; timeout?: unknown };
              if (
                typeof input?.command !== 'string' ||
                (input.timeout !== undefined &&
                  (typeof input.timeout !== 'number' || !Number.isFinite(input.timeout)))
              )
                throw new Error('The workspace command or timeout is invalid.');
              return untilAborted(run(signal), signal);
            },
            { ...options, execution: source, tracker },
          );
          return admitted ? pending.finally(admitted.settle) : pending;
        };
      const bind = (turn: Turn, take: () => Promise<unknown>, tracker = progress): AgentTool[] =>
        bindTools(
          {
            progress,
            skills,
            dependencies,
            connections,
            context,
            assertActive,
            admission,
            guard,
            admissions,
          },
          turn,
          take,
          tracker,
        );
      const instructions = (compact: boolean) =>
        context.proactivity
          ? { systemPrompt: context.proactivity.instructions + '\n' + observerGuide }
          : systemPrompt(
              workspace,
              dependencies.skills,
              context.taskContext,
              context.background,
              compact,
            );
      const system = instructions(false);
      const owner = ownerContext(context, catalog);
      const compactInstructions = {
        ...instructions(true),
        ownerContext: compactOwnerContext(context, catalog),
      };
      const ownerGate = () =>
        admissions.getStore()?.admit ??
        (async (asks: boolean) => {
          if (!asks) return;
          answerFirst();
          await readFirst();
        });
      const shared = {
        context: {
          ...context,
          requestCredential: (input: Parameters<RuntimeContext['requestCredential']>[0]) =>
            context.requestCredential(input, ownerGate()),
          ...(context.requestPayment
            ? {
                requestPayment: (input: unknown) => context.requestPayment!(input, ownerGate()),
              }
            : {}),
          integration: async (
            action: string,
            args: Record<string, unknown>,
            callSignal?: AbortSignal,
            admit?: (asks: boolean, read?: boolean) => Promise<void>,
          ) => {
            const gate = admissions.getStore()?.admit;
            let ranAsRead = false;
            let reportedReadResult: boolean | undefined;
            const source = JSON.stringify([action, args.connectionId, args.tool]);
            const email = JSON.stringify(args);
            const result = await context
              .integration(
                action,
                args,
                callSignal,
                async (asks: boolean, read?: boolean) => {
                  if (read && !asks && action !== 'SEARCH_TOOLS') ranAsRead = true;
                  await admit?.(asks, read);
                  await gate?.(asks, read);
                },
                nestedCalls.getStore(),
                (succeeded: boolean) => {
                  reportedReadResult = succeeded;
                },
              )
              .catch((error: unknown) => {
                if (error instanceof ScheduledAppReadError && error.outage)
                  appOutages.set(source, (dependencies.redactError ?? String)(error.message));
                if (error instanceof ScheduledEmailError)
                  failedEmails.set(email, {
                    unsent: error.unsent,
                    reason: (dependencies.redactError ?? String)(error.message),
                  });
                throw error;
              });
            if (reportedReadResult ?? integrationResultSucceeded(action, result)) {
              appOutages.delete(source);
              if (sendsEmail(action)) failedEmails.delete(email);
              if (action === 'SEARCH_TOOLS') state.appSearchFailure = undefined;
              else {
                state.fallbackSucceeded = true;
                if (ranAsRead) appReadSucceeded = true;
                else {
                  appActed = true;
                  if (sendsEmail(action) || !/^(?:GMAIL|OUTLOOK)_/.test(action))
                    state.actedOutside = true;
                }
              }
            }
            return result;
          },
          manage: async (action: string, args: Record<string, unknown>) => {
            const result = await context.manage(action, args, admissions.getStore()?.admit);
            signal.throwIfAborted();
            if (action === 'schedule_record_observation') scheduleObserved = true;
            if (action === 'memory_forget' || action === 'memory_control')
              context.memoryBrief = undefined;
            return result;
          },
          ...(context.browserStep
            ? {
                browserStep: async (request: BrowserStep) => {
                  const step = await context.browserStep!(request, ownerGate());
                  if (typeof step !== 'object' || !('record' in step)) return step;
                  return {
                    record: async () => {
                      await step.record();
                      state.actedOutside = true;
                    },
                  };
                },
              }
            : {}),
        },
        computer: browser,
        reply: async (
          text: string,
          id?: string,
          replyToMessageId?: string,
          presentation?: Presentation,
          handoff?: boolean,
          partial?: boolean,
        ) => {
          const chat = !context.taskContext && !handoff;
          const delivery = await deliverReply(text, id, replyToMessageId, presentation, handoff);
          if (delivery.delivered && chat && !partial) {
            spoke = true;
          }
          if (delivery.delivered && !handoff)
            state.owed = replyToMessageId
              ? state.owed.filter((owedId) => owedId !== replyToMessageId)
              : partial
                ? state.owed
                : [];
          return delivery;
        },
        pause,
        checkInCost: () =>
          overBudget()
            ? {
                spent: dollars(checkInSpent),
                plan: dollars(Math.min(checkInPlan, checkInSpent)),
              }
            : undefined,
        confirm,
        visited: (browserId: string, url: string) => {
          const host = URL.parse(url)?.host;
          if (host) sites.set(browserId, host);
        },
      };
      const connections = context.proactivity ? [] : connectedTools(shared, catalog);
      const helper = {
        systemPrompt: helperPrompt(workspace, maxChildSteps, childTimeoutMs / 1000),
        ownerContext: owner,
        compactInstructions: {
          systemPrompt: helperPrompt(workspace, maxChildSteps, childTimeoutMs / 1000, true),
          ownerContext: compactInstructions.ownerContext,
        },
      };
      const delegate = (title: string, instruction: string) =>
        runHelper(
          {
            assertActive,
            execution,
            workspace,
            sandboxTool,
            context,
            agent,
            helper,
            bind,
            shared,
            stopped: () => stopped,
            overBudget,
            countUsage,
            children,
            dependencies,
            computer,
            signal,
          },
          title,
          instruction,
        );
      const tools = bind(
        {
          ...shared,
          execution,
          delegate,
        },
        async () => {
          if (!browsed) await computer.hold(browserId, false).catch(() => {});
          browsed = true;
        },
      );
      const instruct = (instruction: string) =>
        `${currentUserTime(context.timeZone)}\n${instruction}`;
      const { takeMessages } = context;
      const { inline, nativeAudio } = turnAttachments({
        context,
        dependencies,
        session: () => session,
        threadId,
        signal,
        execution,
        overBudget,
        countUsage,
      });
      await context.emit('agent_start', 'Main agent', { execution });
      let compactedDuringTurn = false;
      const opening = agent.open({
        ...execution,
        ...(context.model ? { model: context.model } : {}),
        ...(!context.modelChosen && (context.taskContext || coordinator || context.proactivity)
          ? { lighterEffort: true }
          : {}),
        automatic: Boolean(context.automatic),
        contextRestart: context.contextRestart,
        ...(context.proactivity ? { restricted: true } : {}),
        newRequest: !context.resumed,
        ...(context.scheduleCache ? { scheduleCache: context.scheduleCache } : {}),
        ...(sessionId === threadId && !context.proactivity && dependencies.keepWarm
          ? { keepWarm: () => dependencies.keepWarm!(threadId) }
          : {}),
        ...system,
        ownerContext: owner,
        compactInstructions,
        tools,
        workspace,
        ...(context.readAudio ? { readAudio: context.readAudio } : {}),
        timeZone: context.timeZone,
        runTool: sandboxTool(execution, workspace.path),
        shouldStop: (results) => {
          if (stopped || state.finalDelivered) return true;
          if (progress.stopped(results)) return true;
          if (state.checkInBlocked) checkInStrikes++;
          state.checkInBlocked = false;
          return (checkInStopped = checkInStrikes >= 2);
        },
        nextMessages:
          takeMessages &&
          (async (step?: { ending: boolean }) => {
            const budget = { left: imageBudget };
            const messages = [];
            const incoming = await takeMessages();
            if (incoming.length) {
              requestRevision++;
              state.finalDelivered = false;
              context.memoryBrief = undefined;
              checkInSpent = checkInPlan = checkInStrikes = 0;
              state.owed = [...state.owed, ...incoming.map((message) => message.id)];
              owedRefused = false;
            }
            for (const [index, message] of incoming.entries()) {
              const batch = { index, total: incoming.length };
              const { images, omitted, analysis } = await inline(
                message.attachments,
                message.text,
                budget,
              );
              const fallback = instruct(steeredInstruction(message, omitted, analysis, batch));
              const audio = nativeAudio(message.attachments, fallback);
              messages.push({
                text: audio
                  ? instruct(
                      steeredInstruction(
                        { ...message, text: message.audioCaption ?? message.text },
                        omitted,
                        analysis,
                        batch,
                      ),
                    )
                  : fallback,
                images,
                ...(audio ? { audio } : {}),
              });
            }
            if (messages.length) {
              pendingReplies = pendingReplies.then(() =>
                context.emit('steered', '', { execution }).catch(() => {}),
              );
              void pendingReplies.catch(() => {});
            }
            const language =
              step?.ending && !incoming.length ? undefined : await context.currentLanguage?.();
            if (language?.owner && language.owner.at !== context.conversationLanguage?.owner?.at) {
              context.conversationLanguage = language;
              if (!incoming.length)
                messages.push({ text: instruct(languageInstruction(language)), images: [] });
            }
            return messages;
          }),
        onEvent: (event) => {
          countUsage(event);
          if (event.type === 'provider_usage' && event.usage.operation === 'compaction') {
            compactedDuringTurn = true;
            forgetSentMemory(sessionId, sentMemory);
          }
          if (
            state.finalDelivered &&
            ['message_start', 'text_delta', 'thinking', 'message_end', 'final'].includes(event.type)
          )
            return;
          if (event.type === 'thinking' && !stopped) {
            const thought = (dependencies.redactError ?? String)(event.title).replace(/\s+/g, ' ');
            pendingReplies = pendingReplies.then(() =>
              context.emit('thought', thought, { execution }).catch(() => {}),
            );
            void pendingReplies.catch(() => {});
          }
          if (event.type === 'retry' && !stopped) {
            const retry = `${event.model} failed, trying again (${event.attempt} of ${event.attempts})`;
            pendingReplies = pendingReplies.then(() =>
              context.emit('retry', retry, { execution }).catch(() => {}),
            );
            void pendingReplies.catch(() => {});
          }
          if (event.type === 'fallback' && event.to !== fallbackNoted) {
            fallbackNoted = event.to;
            const note = `${event.from} failed, so this used ${event.to}.`;
            pendingReplies = pendingReplies.then(() =>
              context.emit('retry', note, { execution }).catch(() => {}),
            );
            void pendingReplies.catch(() => {});
          }
          if (event.type === 'message_start') {
            completeStream();
            streamId = randomUUID();
            modelError = undefined;
            contextExhausted = false;
          }
          if (event.type === 'message_end') {
            if (event.status === 'succeeded') {
              modelError = undefined;
              modelIncomplete = undefined;
            }
            if (event.status === 'incomplete')
              modelIncomplete = event.contextExhausted ? 'context' : 'output';
            flushText();
            const handsOff =
              !context.taskContext &&
              !state.owed.length &&
              (event.beforeTool === 'task' || (event.beforeTool === 'skills' && !spoke));
            const text = streamSubmitted || stopped || handsOff ? '' : streamedText.trim();
            if (
              text &&
              !modelError &&
              (event.status === undefined || event.status === 'succeeded')
            ) {
              if (speakNext || state.owed.length) {
                queueStreamReply(text, streamId ?? randomUUID());
                state.lastNote = '';
                state.owed = [];
              } else {
                state.lastNote = text;
                const step = (dependencies.redactError ?? String)(text.split('\n')[0]!).replace(
                  /\s+/g,
                  ' ',
                );
                pendingReplies = pendingReplies.then(() =>
                  context.emit('step', step, { execution }).catch(() => {}),
                );
                void pendingReplies.catch(() => {});
              }
            }
            speakNext = false;
            completeStream();
          }
          if (event.type === 'error') {
            modelError = event.message;
            contextExhausted = event.contextExhausted === true;
            modelFailure = event.failure;
          }
          if (event.type === 'final') {
            modelError = undefined;
            modelIncomplete = undefined;
            finalText = context.taskContext ? stripToolMarkup(event.text) : event.text.trim();
            answered ||= Boolean(finalText);
          }
          if (stopped || !speaks) return;
          if (event.type === 'text_delta') {
            streamId ??= randomUUID();
            bufferedText += event.text;
            if (/[.!?\n]\s*$/.test(bufferedText)) flushText();
          }
          if (event.type === 'final') {
            pendingReplies = pendingReplies.then(() =>
              context.emit('final', '', { execution }).catch(() => {}),
            );
            if (state.taskStartRevision === requestRevision && !state.owed.length)
              streamSubmitted = true;
            else queueStreamReply(event.text, streamId ?? randomUUID());
          }
        },
      });
      session = await opening;
      signal.throwIfAborted();
      const resumed = session.resumed;
      const compact = session.compactContext === true;
      const { images, omitted, analysis } = await inline(context.attachments, context.prompt);
      const memoryMode =
        context.proactivity || context.scheduleCache || context.automatic
          ? 'skip'
          : resumed
            ? 'reuse'
            : 'record';
      if (compact || !resumed) forgetSentMemory(sessionId, sentMemory);
      const preparedMemory =
        !compact && context.memoryBrief
          ? prepareSentMemory(
              sessionId,
              context.memoryBrief,
              memoryMode,
              sentMemory,
              context.history,
            )
          : undefined;
      const requestContext = compact
        ? {
            ...context,
            history: compactHistory(context.history),
            relatedConversation: undefined,
            tasks: [],
            memoryBrief: context.memoryBrief && compactMemory(context.memoryBrief),
          }
        : preparedMemory
          ? {
              ...context,
              memoryBrief: preparedMemory.brief,
            }
          : context;
      const observer = context.proactivity
        ? observerInstruction(
            requestContext,
            resumed && !compact,
            currentUserTime(context.timeZone),
            sourceReads,
          )
        : undefined;
      const scheduled =
        !context.proactivity && context.scheduleCache
          ? scheduledInstruction(
              requestContext,
              resumed && !compact,
              omitted,
              currentUserTime(context.timeZone),
              analysis,
            )
          : undefined;
      const fallback =
        observer?.text ??
        scheduled?.text ??
        instruct(firstInstruction(requestContext, resumed && !compact, omitted, analysis));
      const audio = nativeAudio(context.attachments, fallback);
      const nativeContext = audio
        ? {
            ...requestContext,
            prompt: context.audioCaption ?? context.prompt,
          }
        : requestContext;
      const paused = () =>
        `Paused at the ${dollars(context.checkIn!.budgetUsd)} check-in. Reply to keep going.`;
      const settlePrompt = async () => {
        await pendingReplies;
        signal.throwIfAborted();
        const toolFailure = progress.failure(dependencies.redactError ?? String);
        if (toolFailure) throw toolFailure;
        if (modelError)
          throw Object.assign(
            new (contextExhausted ? ContextLimitError : ModelRequestError)(
              `The model request failed: ${(dependencies.redactError ?? String)(modelError)}`,
            ),
            { failure: modelFailure },
          );
        if (modelIncomplete === 'context' && status === 'succeeded')
          throw new ContextLimitError(
            `The model response was cut off because its context is full. Choose a model with a larger context in ${appPages['/settings/models']}.`,
          );
        if (modelIncomplete && status === 'succeeded')
          throw new OutputLimitError(
            `The model response was cut off at its output limit. Say continue to pick up where it stopped, or choose a model with a larger output limit in ${appPages['/settings/models']}.`,
          );
        if (stopped && status === 'succeeded') throw new Error('The turn was stopped.');
        if (status === 'succeeded' && (context.proactivity ? overBudget() : checkInStopped)) {
          status = 'waiting_user';
          waitingFor = 'question';
          waitingMessage = paused();
          waitingReplyTo = undefined;
        }
      };
      await session!.prompt(
        audio
          ? instruct(firstInstruction(nativeContext, resumed && !compact, omitted, analysis))
          : fallback,
        images,
        audio,
        audio ? undefined : (observer?.stable ?? scheduled?.stable),
      );
      await settlePrompt();
      let silentSchedule = false;
      let nudgeFailure: string | undefined;
      let nudgeError: unknown;
      if (
        context.scheduledRun &&
        !context.proactivity &&
        !speaks &&
        status === 'succeeded' &&
        !stopped &&
        !state.reported &&
        !scheduleObserved
      ) {
        const undelivered = stripToolMarkup(finalText);
        const quietEnding = Boolean(undelivered) && isQuietReply(undelivered);
        if (!quietEnding && (undelivered || (!state.taskRecorded && !scheduleBlocked()))) {
          finalText = '';
          answered = false;
          let nudgeSucceeded = false;
          try {
            await session!.prompt(
              instruct(
                'You ended this scheduled run without calling send_message, so nothing was sent to the owner.\nIf this schedule asks for a delivery in every run (such as a briefing, digest, reminder or report) or found an alert, useful result or blocker the owner asked for, call send_message now with the complete message for the owner, or ask_user when blocked on a necessary question. Otherwise—when this is a watch, check-in or background action with nothing to send—record the observation with nod schedule_record_observation if the schedule asks for one, then reply with NO_REPLY. If recording it shows a change the owner asked to hear about, call send_message with that change instead. Do not repeat any action you already took in this run.',
              ),
              [],
              undefined,
              observer?.stable ?? scheduled?.stable,
            );
            await settlePrompt();
            nudgeSucceeded = true;
          } catch (error) {
            if (stopped || signal.aborted) throw error;
            nudgeError = error;
            nudgeFailure = (dependencies.redactError ?? String)(
              error instanceof Error ? error.message : String(error),
            ).slice(0, 1000);
            modelError = undefined;
            modelFailure = undefined;
            modelIncomplete = undefined;
            contextExhausted = false;
          }
          if (
            status === 'succeeded' &&
            !stopped &&
            !state.reported &&
            !scheduleObserved &&
            !scheduleBlocked()
          ) {
            const retryText = nudgeSucceeded ? stripToolMarkup(finalText) : '';
            const text = (retryText && !isPlaceholder(retryText) ? retryText : '') || undelivered;
            const declined = nudgeSucceeded && text && isQuietNudgeReply(text);
            if (!declined && !(text && (await deliverReply(text)).delivered) && !lastReply)
              silentSchedule = !state.taskRecorded;
          }
        }
      }
      if (
        context.taskContext &&
        !context.automatic &&
        !context.scheduledRun &&
        status === 'succeeded' &&
        !stopped &&
        !state.reported &&
        !state.taskRecorded &&
        !scheduleObserved &&
        !state.lastNote &&
        !finalText
      ) {
        try {
          await session!.prompt(
            instruct(
              'You ended this task without sending anything, so the owner has no result. Call send_message {intent:"final"} now with the result of the task, or with what blocked it and the closest next step. Use ask_user only when blocked on a necessary question.',
            ),
            [],
            undefined,
          );
          await settlePrompt();
        } catch (error) {
          if (stopped || signal.aborted) throw error;
          modelError = undefined;
          modelIncomplete = undefined;
          contextExhausted = false;
        }
      }
      if (
        speaks &&
        !context.proactivity &&
        status === 'succeeded' &&
        !answered &&
        !state.reported &&
        state.lastNote
      )
        await deliverReply(state.lastNote);
      const result =
        context.taskContext &&
        finalText &&
        !state.finalDelivered &&
        finalText !== lastReply &&
        !isPlaceholder(finalText)
          ? finalText
          : undefined;
      const spokenReply = result || lastReply;
      const answer =
        context.taskContext && status === 'succeeded'
          ? state.finalDelivered
            ? lastReply
            : finalText
          : '';
      waitingForUser = status !== 'succeeded';
      completed = true;
      const unread =
        context.scheduledRun &&
        !context.proactivity &&
        !spokenReply &&
        !lastPresentation &&
        !state.reported &&
        !state.taskRecorded &&
        !appActed
          ? appOutages.values().next().value
          : undefined;
      const emailReasons = [...failedEmails.values()]
        .sort((a, b) => Number(a.unsent) - Number(b.unsent))
        .map((email) => email.reason);
      const blocked = [...new Set([...emailReasons, scheduleBlocked() ?? unread])]
        .filter(Boolean)
        .join('\n');
      if (status === 'succeeded' && blocked && !state.scheduleCompleted)
        return {
          status: 'failed',
          error: blocked,
          failure: state.scheduledReadFailure ? 'connection_service' : 'unknown',
        };
      if (status === 'succeeded' && silentSchedule)
        return {
          status: 'failed',
          error: nudgeFailure
            ? `This run finished without sending a message: the model ended without one, and asking it again failed: ${nudgeFailure}`
            : 'This run finished without sending a message: the model ended without one, even after Nod asked it again.',
          failure: 'no_message',
          ...(nudgeError !== undefined ? { cause: nudgeError } : {}),
        };
      if (compactedDuringTurn) forgetSentMemory(sessionId, sentMemory);
      else preparedMemory?.commit();
      return {
        status,
        ...(status === 'succeeded' && blocked
          ? {
              error: `Nod says it finished another way after this failed: ${blocked.slice(0, 2000)}`,
            }
          : {}),
        ...(result ? { result } : {}),
        ...(spokenReply ? { spokenReply } : {}),
        ...(answer ? { completed: answer } : {}),
        ...(waitingFor ? { waitingFor } : {}),
        ...(waitingMessage ? { message: waitingMessage } : {}),
        ...(waitingMessage && waitingReplyTo ? { replyToMessageId: waitingReplyTo } : {}),
        ...(waitingPresentation ? { presentation: waitingPresentation } : {}),
        ...(answerChoices ? { answerChoices } : {}),
        ...(handoffBrowserId ? { handoffBrowserId } : {}),
      };
    } finally {
      stopped = true;
      completeStream();
      signal.removeEventListener('abort', abort);
      try {
        await Promise.resolve()
          .then(() => session?.dispose())
          .catch((error: unknown) => {
            if (!signal.aborted) throw error;
          });
      } finally {
        await Promise.allSettled([...activeToolCalls]);
        activeTurns.delete(context.turnId);
        if (!screened)
          await context
            .emit(
              waitingForUser ? 'agent_waiting' : !completed ? 'agent_failed' : 'agent_complete',
              'Main agent',
              { execution },
            )
            .catch(() => {});
        if (
          sessionId !== threadId &&
          sessionId !== context.bot?.id &&
          !context.taskContext &&
          !waitingForUser &&
          (browsed || context.resumed)
        )
          await computer.clear(browserId).catch(() => {});
        finished();
      }
    }
  }

  return {
    runTurn,
    dispose: () => {
      disposed = true;
      disposal ??= (async () => {
        const pending = [...activeTurns.values()];
        for (const task of pending) task.abort();
        let failed = false;
        for (const [name, close] of [
          ['agent', () => agent.dispose()],
          ['turns', () => Promise.all(pending.map((task) => task.done))],
          ['computer', () => computer.dispose()],
          ['workspace', () => dependencies.workspace.dispose()],
        ] as const) {
          if (completedDisposals.has(name)) continue;
          try {
            await close();
            completedDisposals.add(name);
          } catch {
            failed = true;
          }
        }
        if (failed) throw new Error('Some runtime resources could not close.');
      })().catch((error) => {
        disposal = undefined;
        throw error;
      });
      return disposal;
    },
  };
}
