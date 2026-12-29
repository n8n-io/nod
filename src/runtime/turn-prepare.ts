import { mkdir } from 'node:fs/promises';
import type { AgentEvent, RuntimeContext, RuntimeResult } from '../ports/agent.ts';
import type { Workspace } from '../ports/computer.ts';
import type { MemoryBrief } from '../ports/memory-recall.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { TurnState } from './turn-state.ts';
import { dollars, textResult, untilAborted, withFolders } from './turn-tools.ts';
import { delimit } from './untrusted.ts';

export async function prepareTurn({
  state,
  context,
  dependencies,
  execution,
  signal,
  overBudget,
  countUsage,
  checkInUsed,
}: {
  state: TurnState;
  context: RuntimeContext;
  dependencies: {
    workspace: Workspace;
    prepareMemory?(
      context: RuntimeContext,
      execution: ExecutionScope & { onEvent(event: AgentEvent): void },
      canContinue: () => boolean,
    ): Promise<MemoryBrief | undefined>;
    withExecution?<T>(
      execution: ExecutionScope & { onEvent(event: AgentEvent): void },
      work: () => T,
    ): T;
  };
  execution: ExecutionScope;
  signal: AbortSignal;
  overBudget(): boolean;
  countUsage(event: AgentEvent): void;
  checkInUsed(): string;
}): Promise<
  RuntimeResult | { sourceReads: string | undefined; workspace: ReturnType<Workspace['open']> }
> {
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
  return { sourceReads, workspace };
}
