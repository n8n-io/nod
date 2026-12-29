import type { FlightSearch } from '../ports/flights.ts';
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
  Documentation,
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
import { threadIdentity } from '../ports/thread-identity.ts';
import {
  compactHistory,
  compactMemory,
  forgetSentMemory,
  prepareSentMemory,
  compactOwnerContext,
  firstInstruction,
  helperPrompt,
  observerInstruction,
  observerGuide,
  scheduledInstruction,
  ownerContext,
  systemPrompt,
  type SentMemoryStore,
} from './prompt.ts';
import { currentUserTime } from './time-context.ts';
import { connectedTools, mcpToolNames } from './tools.ts';
import type { Turn } from './turn.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { MemoryBrief } from '../ports/memory-recall.ts';
import { delimit } from './untrusted.ts';
import {
  classifyToolFailure,
  toolProgress,
  maxChildSteps,
  childTimeoutMs,
  inlineChars,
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
import { isQuietNudgeReply, stripToolMarkup, turnReply } from './turn-reply.ts';
import { openSession } from './turn-session.ts';
import { sharedTurn } from './turn-shared.ts';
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
    const state = turnState(context);
    let session: AgentSession | undefined;
    const sites = new Map<string, string>();
    const appOutages = new Map<string, string>();
    const failedEmails = new Map<string, { unsent: boolean; reason: string }>();
    const scheduleBlocked = () =>
      state.scheduledReadFailure ??
      (state.appReadSucceeded ? undefined : (state.appReadFailure ?? state.appSearchFailure));
    const progress = toolProgress();
    const overBudget = () =>
      context.checkIn !== undefined && state.checkInSpent >= context.checkIn.budgetUsd;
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
        state.checkInSpent += usage.costUsd ?? usage.estimateUsd ?? 0;
        if (usage.costUsd == null) state.checkInPlan += usage.estimateUsd ?? 0;
      }
    };
    const checkInUsed = () => {
      const plan = Math.min(state.checkInPlan, state.checkInSpent);
      if (plan < 0.005) return dollars(state.checkInSpent);
      return state.checkInSpent - plan < 0.005
        ? `${dollars(state.checkInSpent)} of ChatGPT plan usage at API prices`
        : `${dollars(state.checkInSpent)} (${dollars(plan)} of it ChatGPT plan usage at API prices)`;
    };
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
      state.stopped = true;
      lifecycle.abort();
      abortSession();
    };
    activeTurns.set(context.turnId, { abort, done });
    signal.addEventListener('abort', abort, { once: true });

    const coordinator = !context.taskContext && !context.background && !context.proactivity;
    const speaks = !context.proactivity && (!context.background || Boolean(context.taskContext));
    const { isPlaceholder, deliverReply, flushText, queueStreamReply, completeStream } = turnReply({
      state,
      context,
      signal,
      speaks,
    });
    const answerFirst = (question = false) => {
      if (!state.owed.length || state.owedRefused || !speaks) return;
      state.owedRefused = true;
      throw new Error(
        `Not run, and no question was asked: the owner's latest messages have no answer yet. ${question ? 'Answer anything else they asked first with send_message (or one short lead line before the question), keep the question short, and call this again. If the question is all they need, call it again unchanged' : 'Answer them in text now, then call this again'}.`,
      );
    };
    const unread = async () =>
      speaks && Boolean(context.hasQueuedMessages) && (await context.hasQueuedMessages!());
    const readFirst = async () => {
      if (state.unreadRefused === state.requestRevision || !(await unread())) return;
      state.unreadRefused = state.requestRevision;
      throw new Error(
        'Not run, and no question was asked: the owner sent new messages you have not read yet. They follow this result; read them, then ask only if you still need to.',
      );
    };
    const pause: Turn['pause'] = async (reason, message, choices, options) => {
      if (reason === 'question') {
        if (!splitQuestion(message ?? '').lead) answerFirst(true);
        await readFirst();
      }
      if (state.browsed) {
        const hold = computer.hold(browserId, true);
        if (reason === 'browser') await hold;
        else await hold.catch(() => {});
      }
      state.status = reason === 'credentials' ? 'waiting_credentials' : 'waiting_user';
      state.waitingFor = reason === 'browser' ? 'question' : reason;
      state.waitingMessage = message;
      state.waitingReplyTo = reason === 'question' ? options?.replyToMessageId : undefined;
      state.waitingPresentation = reason === 'question' ? options?.presentation : undefined;
      state.answerChoices = reason === 'question' ? choices : undefined;
      if (reason === 'browser') state.handoffBrowserId = browserId;
      state.stopped = true;
      abortSession();
    };
    const confirm = async (result: unknown) => {
      if (!(result && typeof result === 'object' && appConfirmation in result)) return result;
      const gate = admissions.getStore();
      if (gate) gate.asked = true;
      await pause('approval');
      return confirmationNotice;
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
      if (state.stopped || state.status !== 'succeeded')
        throw new Error('This execution segment has stopped.');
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
      requestRevision: () => state.requestRevision,
      stopped: () => state.stopped,
      status: () => state.status,
      pendingReplies: () => state.pendingReplies,
      checkInPlan: () => state.checkInPlan,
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
        state.completed = state.screened = true;
        return { status: state.status };
      }
      if (dependencies.prepareMemory && !overBudget() && !context.spendingLimitReached) {
        context.memoryBrief = await untilAborted(
          dependencies.prepareMemory(
            context,
            { ...execution, onEvent: countUsage },
            () => !state.stopped && !overBudget(),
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
      const shared = sharedTurn({
        state,
        context,
        dependencies,
        signal,
        admissions,
        nestedCalls,
        appOutages,
        failedEmails,
        sites,
        browser,
        answerFirst,
        readFirst,
        deliverReply,
        pause,
        confirm,
        overBudget,
      });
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
            stopped: () => state.stopped,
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
          if (!state.browsed) await computer.hold(browserId, false).catch(() => {});
          state.browsed = true;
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
      const opening = openSession({
        state,
        agent,
        context,
        dependencies,
        execution,
        sessionId,
        threadId,
        coordinator,
        speaks,
        progress,
        sentMemory,
        system,
        owner,
        compactInstructions,
        tools,
        workspace,
        sandboxTool,
        takeMessages,
        countUsage,
        instruct,
        inline,
        nativeAudio,
        flushText,
        queueStreamReply,
        completeStream,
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
        await state.pendingReplies;
        signal.throwIfAborted();
        const toolFailure = progress.failure(dependencies.redactError ?? String);
        if (toolFailure) throw toolFailure;
        if (state.modelError)
          throw Object.assign(
            new (state.contextExhausted ? ContextLimitError : ModelRequestError)(
              `The model request failed: ${(dependencies.redactError ?? String)(state.modelError)}`,
            ),
            { failure: state.modelFailure },
          );
        if (state.modelIncomplete === 'context' && state.status === 'succeeded')
          throw new ContextLimitError(
            `The model response was cut off because its context is full. Choose a model with a larger context in ${appPages['/settings/models']}.`,
          );
        if (state.modelIncomplete && state.status === 'succeeded')
          throw new OutputLimitError(
            `The model response was cut off at its output limit. Say continue to pick up where it stopped, or choose a model with a larger output limit in ${appPages['/settings/models']}.`,
          );
        if (state.stopped && state.status === 'succeeded') throw new Error('The turn was stopped.');
        if (
          state.status === 'succeeded' &&
          (context.proactivity ? overBudget() : state.checkInStopped)
        ) {
          state.status = 'waiting_user';
          state.waitingFor = 'question';
          state.waitingMessage = paused();
          state.waitingReplyTo = undefined;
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
        state.status === 'succeeded' &&
        !state.stopped &&
        !state.reported &&
        !state.scheduleObserved
      ) {
        const undelivered = stripToolMarkup(state.finalText);
        const quietEnding = Boolean(undelivered) && isQuietReply(undelivered);
        if (!quietEnding && (undelivered || (!state.taskRecorded && !scheduleBlocked()))) {
          state.finalText = '';
          state.answered = false;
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
            if (state.stopped || signal.aborted) throw error;
            nudgeError = error;
            nudgeFailure = (dependencies.redactError ?? String)(
              error instanceof Error ? error.message : String(error),
            ).slice(0, 1000);
            state.modelError = undefined;
            state.modelFailure = undefined;
            state.modelIncomplete = undefined;
            state.contextExhausted = false;
          }
          if (
            state.status === 'succeeded' &&
            !state.stopped &&
            !state.reported &&
            !state.scheduleObserved &&
            !scheduleBlocked()
          ) {
            const retryText = nudgeSucceeded ? stripToolMarkup(state.finalText) : '';
            const text = (retryText && !isPlaceholder(retryText) ? retryText : '') || undelivered;
            const declined = nudgeSucceeded && text && isQuietNudgeReply(text);
            if (!declined && !(text && (await deliverReply(text)).delivered) && !state.lastReply)
              silentSchedule = !state.taskRecorded;
          }
        }
      }
      if (
        context.taskContext &&
        !context.automatic &&
        !context.scheduledRun &&
        state.status === 'succeeded' &&
        !state.stopped &&
        !state.reported &&
        !state.taskRecorded &&
        !state.scheduleObserved &&
        !state.lastNote &&
        !state.finalText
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
          if (state.stopped || signal.aborted) throw error;
          state.modelError = undefined;
          state.modelIncomplete = undefined;
          state.contextExhausted = false;
        }
      }
      if (
        speaks &&
        !context.proactivity &&
        state.status === 'succeeded' &&
        !state.answered &&
        !state.reported &&
        state.lastNote
      )
        await deliverReply(state.lastNote);
      const result =
        context.taskContext &&
        state.finalText &&
        !state.finalDelivered &&
        state.finalText !== state.lastReply &&
        !isPlaceholder(state.finalText)
          ? state.finalText
          : undefined;
      const spokenReply = result || state.lastReply;
      const answer =
        context.taskContext && state.status === 'succeeded'
          ? state.finalDelivered
            ? state.lastReply
            : state.finalText
          : '';
      state.waitingForUser = state.status !== 'succeeded';
      state.completed = true;
      const unread =
        context.scheduledRun &&
        !context.proactivity &&
        !spokenReply &&
        !state.lastPresentation &&
        !state.reported &&
        !state.taskRecorded &&
        !state.appActed
          ? appOutages.values().next().value
          : undefined;
      const emailReasons = [...failedEmails.values()]
        .sort((a, b) => Number(a.unsent) - Number(b.unsent))
        .map((email) => email.reason);
      const blocked = [...new Set([...emailReasons, scheduleBlocked() ?? unread])]
        .filter(Boolean)
        .join('\n');
      if (state.status === 'succeeded' && blocked && !state.scheduleCompleted)
        return {
          status: 'failed',
          error: blocked,
          failure: state.scheduledReadFailure ? 'connection_service' : 'unknown',
        };
      if (state.status === 'succeeded' && silentSchedule)
        return {
          status: 'failed',
          error: nudgeFailure
            ? `This run finished without sending a message: the model ended without one, and asking it again failed: ${nudgeFailure}`
            : 'This run finished without sending a message: the model ended without one, even after Nod asked it again.',
          failure: 'no_message',
          ...(nudgeError !== undefined ? { cause: nudgeError } : {}),
        };
      if (state.compactedDuringTurn) forgetSentMemory(sessionId, sentMemory);
      else preparedMemory?.commit();
      return {
        status: state.status,
        ...(state.status === 'succeeded' && blocked
          ? {
              error: `Nod says it finished another way after this failed: ${blocked.slice(0, 2000)}`,
            }
          : {}),
        ...(result ? { result } : {}),
        ...(spokenReply ? { spokenReply } : {}),
        ...(answer ? { completed: answer } : {}),
        ...(state.waitingFor ? { waitingFor: state.waitingFor } : {}),
        ...(state.waitingMessage ? { message: state.waitingMessage } : {}),
        ...(state.waitingMessage && state.waitingReplyTo
          ? { replyToMessageId: state.waitingReplyTo }
          : {}),
        ...(state.waitingPresentation ? { presentation: state.waitingPresentation } : {}),
        ...(state.answerChoices ? { answerChoices: state.answerChoices } : {}),
        ...(state.handoffBrowserId ? { handoffBrowserId: state.handoffBrowserId } : {}),
      };
    } finally {
      state.stopped = true;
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
        if (!state.screened)
          await context
            .emit(
              state.waitingForUser
                ? 'agent_waiting'
                : !state.completed
                  ? 'agent_failed'
                  : 'agent_complete',
              'Main agent',
              { execution },
            )
            .catch(() => {});
        if (
          sessionId !== threadId &&
          sessionId !== context.bot?.id &&
          !context.taskContext &&
          !state.waitingForUser &&
          (state.browsed || context.resumed)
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
