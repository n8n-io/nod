import type { FlightSearch } from '../ports/flights.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type {
  Agent,
  AgentEvent,
  AgentImage,
  AgentSession,
  AgentTool,
  Documentation,
  RuntimeContext,
  RuntimeObservation,
  RuntimeResult,
  SkillLibrary,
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
  dollars,
  webTarget,
  textResult,
  withFolders,
  untilAborted,
} from './turn-tools.ts';
import { bindTools, runHelper } from './tool-binding.ts';
import { appNames } from './app-names.ts';
import { turnAttachments } from './turn-attachments.ts';
import { turnAdmission, turnGates } from './turn-gates.ts';
import { endTurn, turnSettle } from './turn-ending.ts';
import { turnGuard } from './turn-guard.ts';
import { turnReply } from './turn-reply.ts';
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
    const { answerFirst, readFirst, pause, confirm } = turnGates({
      state,
      context,
      computer,
      browserId,
      speaks,
      admissions,
      abortSession,
    });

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
      const { admission, sandboxTool } = turnAdmission({
        answerFirst,
        readFirst,
        guard,
        assertActive,
        signal,
        progress,
      });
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
      const settlePrompt = turnSettle({
        state,
        context,
        dependencies,
        signal,
        progress,
        overBudget,
      });
      await session!.prompt(
        audio
          ? instruct(firstInstruction(nativeContext, resumed && !compact, omitted, analysis))
          : fallback,
        images,
        audio,
        audio ? undefined : (observer?.stable ?? scheduled?.stable),
      );
      await settlePrompt();
      return await endTurn({
        state,
        context,
        dependencies,
        signal,
        session,
        sessionId,
        sentMemory,
        speaks,
        instruct,
        observer,
        scheduled,
        settlePrompt,
        scheduleBlocked,
        isPlaceholder,
        deliverReply,
        appOutages,
        failedEmails,
        preparedMemory,
      });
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
