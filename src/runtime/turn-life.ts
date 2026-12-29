import { randomUUID } from 'node:crypto';
import type { AgentSession, RuntimeContext, RuntimeObservation } from '../ports/agent.ts';
import type { Computer, Workspace } from '../ports/computer.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { TurnState } from './turn-state.ts';
import { inlineChars } from './turn-tools.ts';

type ActiveTurns = Map<string, { abort(): void; done: Promise<void> }>;

export function startTurn({
  state,
  context,
  dependencies,
  signal,
  threadId,
  lifecycle,
  activeTurns,
  session,
}: {
  state: TurnState;
  context: RuntimeContext;
  dependencies: {
    workspace: Workspace;
    observe?(turnId: string, event: RuntimeObservation): void;
  };
  signal: AbortSignal;
  threadId: string;
  lifecycle: AbortController;
  activeTurns: ActiveTurns;
  session(): AgentSession | undefined;
}) {
  let finished!: () => void;
  const done = new Promise<void>((resolve) => {
    finished = resolve;
  });
  const observe = (event: RuntimeObservation) => {
    if (signal.aborted && !(event.type === 'tool_end' && event.status === 'cancelled')) return;
    try {
      dependencies.observe?.(context.turnId, event);
    } catch {}
  };
  const children = new Set<AgentSession>();
  const abortSession = () => {
    for (const child of [session(), ...children])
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
  return { observe, children, abortSession, abort, spill, finished };
}

export async function finishTurn({
  state,
  context,
  computer,
  execution,
  signal,
  threadId,
  sessionId,
  browserId,
  activeTurns,
  activeToolCalls,
  abort,
  completeStream,
  finished,
  session,
}: {
  state: TurnState;
  context: RuntimeContext;
  computer: Pick<Computer, 'clear'>;
  execution: ExecutionScope;
  signal: AbortSignal;
  threadId: string;
  sessionId: string;
  browserId: string;
  activeTurns: ActiveTurns;
  activeToolCalls: Set<Promise<unknown>>;
  abort(): void;
  completeStream(): void;
  finished(): void;
  session(): AgentSession | undefined;
}) {
  state.stopped = true;
  completeStream();
  signal.removeEventListener('abort', abort);
  try {
    await Promise.resolve()
      .then(() => session()?.dispose())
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
