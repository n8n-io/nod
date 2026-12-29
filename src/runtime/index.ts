import type { FlightSearch } from '../ports/flights.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  Agent,
  AgentEvent,
  AgentImage,
  AgentSession,
  Documentation,
  RuntimeContext,
  RuntimeObservation,
  RuntimeResult,
  SkillLibrary,
} from '../ports/agent.ts';
import type { Computer, Workspace } from '../ports/computer.ts';
import { threadIdentity } from '../ports/thread-identity.ts';
import { type SentMemoryStore } from './prompt.ts';
import { currentUserTime } from './time-context.ts';
import { mcpToolNames } from './tools.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { MemoryBrief } from '../ports/memory-recall.ts';
import { classifyToolFailure, toolProgress, webTarget } from './turn-tools.ts';
import { appNames } from './app-names.ts';
import { turnAttachments } from './turn-attachments.ts';
import { turnGates } from './turn-gates.ts';
import { turnWiring } from './turn-wiring.ts';
import { endTurn, turnSettle } from './turn-ending.ts';
import { turnUsage } from './turn-usage.ts';
import { prepareTurn } from './turn-prepare.ts';
import { firstPrompt } from './turn-prompt.ts';
import { turnGuard } from './turn-guard.ts';
import { finishTurn, startTurn } from './turn-life.ts';
import { turnReply } from './turn-reply.ts';
import { openSession } from './turn-session.ts';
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
    const state = turnState(context);
    let session: AgentSession | undefined;
    const sites = new Map<string, string>();
    const appOutages = new Map<string, string>();
    const failedEmails = new Map<string, { unsent: boolean; reason: string }>();
    const scheduleBlocked = () =>
      state.scheduledReadFailure ??
      (state.appReadSucceeded ? undefined : (state.appReadFailure ?? state.appSearchFailure));
    const progress = toolProgress();
    const core = {
      state,
      context,
      dependencies,
      agent,
      computer,
      skills,
      execution,
      signal,
      threadId,
      sessionId,
      browserId,
      lifecycle,
      activeTurns,
      sentMemory,
      sites,
      appOutages,
      failedEmails,
      scheduleBlocked,
      progress,
      admissions,
      nestedCalls,
    };
    const usage = turnUsage(core);
    const activeToolCalls = new Set<Promise<unknown>>();
    const life = startTurn({ ...core, session: () => session });
    const coordinator = !context.taskContext && !context.background && !context.proactivity;
    const speaks = !context.proactivity && (!context.background || Boolean(context.taskContext));
    const reply = turnReply({ ...core, speaks });
    const gates = turnGates({ ...core, ...life, speaks });
    const assertActive = () => {
      signal.throwIfAborted();
      if (state.stopped || state.status !== 'succeeded')
        throw new Error('This execution segment has stopped.');
      if (state.finalDelivered) throw new Error('The final answer is already delivered.');
    };
    const catalog = mcpToolNames(context.mcpServers ?? []);
    const names = appNames({ context, catalog });
    const turn = {
      ...core,
      ...usage,
      ...life,
      ...reply,
      ...gates,
      ...names,
      activeToolCalls,
      coordinator,
      speaks,
      assertActive,
      catalog,
    };
    const guard = turnGuard({
      ...turn,
      requestRevision: () => state.requestRevision,
      stopped: () => state.stopped,
      status: () => state.status,
      pendingReplies: () => state.pendingReplies,
      checkInPlan: () => state.checkInPlan,
    });
    try {
      signal.throwIfAborted();
      const prepared = await prepareTurn(turn);
      if ('status' in prepared) return prepared;
      const { sourceReads, workspace } = prepared;
      const wiring = turnWiring({ ...turn, guard, workspace });
      const instruct = (instruction: string) =>
        `${currentUserTime(context.timeZone)}\n${instruction}`;
      const { takeMessages } = context;
      const attachments = turnAttachments({ ...turn, session: () => session });
      await context.emit('agent_start', 'Main agent', { execution });
      const opening = openSession({
        ...turn,
        ...wiring,
        ...attachments,
        workspace,
        takeMessages,
        instruct,
      });
      session = await opening;
      signal.throwIfAborted();
      const settlePrompt = turnSettle(turn);
      const prompt = await firstPrompt({ ...turn, ...attachments, session, sourceReads, instruct });
      await settlePrompt();
      return await endTurn({ ...turn, ...prompt, session, instruct, settlePrompt });
    } finally {
      await finishTurn({ ...turn, session: () => session });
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
