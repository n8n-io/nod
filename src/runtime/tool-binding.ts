import type { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { Value } from '@sinclair/typebox/value';
import { Kind, Type } from '@sinclair/typebox';
import type {
  Agent,
  AgentEvent,
  AgentSession,
  AgentSessionOptions,
  AgentTool,
  AgentToolResult,
  Documentation,
  RuntimeContext,
  SkillLibrary,
} from '../ports/agent.ts';
import { MessageRejectedError } from '../ports/agent.ts';
import type { Computer, WorkspaceSession } from '../ports/computer.ts';
import type { FlightSearch } from '../ports/flights.ts';
import { presentationInputSchema } from '../shared/presentation.ts';
import { proactiveUpdateSchema, sourceReadSchema } from '../shared/proactivity.ts';
import { shorten } from '../shared/text.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import { currentUserTime } from './time-context.ts';
import { nodTools, normalizePresentationInput, type connectedTools } from './tools.ts';
import type { Turn } from './turn.ts';
import {
  toolProgress,
  withoutCard,
  withNote,
  maxChildSteps,
  childTimeoutMs,
  parentTools,
  parallelTools,
  orderedTools,
  browserTools,
  withFolders,
} from './turn-tools.ts';

type ToolProgress = ReturnType<typeof toolProgress>;

interface AdmissionGate {
  asked: boolean;
  admit(asks: boolean, read?: boolean): Promise<void>;
}

export interface ToolBinding {
  progress: ToolProgress;
  skills: SkillLibrary | undefined;
  dependencies: { documentation?: Documentation; flights?: FlightSearch };
  connections: ReturnType<typeof connectedTools>;
  context: RuntimeContext;
  assertActive(): void;
  admission(): { gate: AdmissionGate; settle(): void };
  guard(
    name: string,
    params: unknown,
    execute: () => Promise<unknown>,
    options?: { nested?: boolean; execution?: ExecutionScope; tracker?: ToolProgress },
  ): Promise<AgentToolResult>;
  admissions: AsyncLocalStorage<AdmissionGate>;
}

export interface HelperRun {
  assertActive(): void;
  execution: ExecutionScope;
  workspace: WorkspaceSession;
  sandboxTool(
    source: ExecutionScope,
    cwd: string,
    tracker?: ToolProgress,
  ): AgentSessionOptions['runTool'];
  context: RuntimeContext;
  agent: Agent;
  helper: Pick<AgentSessionOptions, 'systemPrompt' | 'ownerContext' | 'compactInstructions'>;
  bind(turn: Turn, take: () => Promise<unknown>, tracker?: ToolProgress): AgentTool[];
  shared: Omit<Turn, 'execution' | 'delegate'>;
  stopped(): boolean;
  overBudget(): boolean;
  countUsage(event: AgentEvent): void;
  children: Set<AgentSession>;
  dependencies: { redactError?(text: string): string };
  computer: Computer;
  signal: AbortSignal;
}

export function bindTools(
  binding: ToolBinding,
  turn: Turn,
  take: () => Promise<unknown>,
  tracker: ToolProgress,
): AgentTool[] {
  const {
    progress,
    skills,
    dependencies,
    connections,
    context,
    assertActive,
    admission,
    guard,
    admissions,
  } = binding;
  return [
    ...nodTools(turn, skills, dependencies.documentation, dependencies.flights),
    ...connections,
  ]
    .filter(
      (tool) =>
        (!turn.execution.parentRunId || !parentTools.has(tool.name)) &&
        (tool.name !== 'bot' || !context.background || Boolean(context.taskContext)) &&
        (!context.proactivity ||
          ['read_source', 'proactive_issue', 'memory', 'task', 'ask_user'].includes(tool.name)),
    )
    .map((tool): AgentTool => {
      const { name, execute } = tool;
      const description =
        context.proactivity && name === 'memory'
          ? 'Read owner context. memory_read {path}, memory_find {query,area?}, history_search {query?,from?,to?,before?,around?} with local dates or ISO timestamps with offsets, and notification_preferences_get {} are the only available actions. Memory is context, not source evidence or permission.'
          : tool.description;
      const parameters =
        context.proactivity && name === 'memory'
          ? Type.Object(
              {
                action: Type.Union(
                  [
                    'memory_read',
                    'memory_find',
                    'history_search',
                    'notification_preferences_get',
                  ].map((action) => Type.Literal(action)),
                ),
                args: Type.Record(Type.String(), Type.Unknown()),
              },
              { additionalProperties: false },
            )
          : tool.parameters;
      const eager = Boolean(tool.eager);
      const deferred = (tool as Partial<Pick<AgentTool, 'deferred'>>).deferred;
      return {
        name,
        description,
        parameters,
        ...(eager ? { eager: true } : {}),
        ...(tool.companions ? { companions: tool.companions } : {}),
        ...(deferred ? { deferred } : {}),
        parallel: Boolean(deferred) || parallelTools.has(name),
        ...(name === 'send_message' || name === 'react_to_message' ? { early: true } : {}),
        execute: async (params, options) => {
          assertActive();
          if (browserTools.has(name)) await take();
          assertActive();
          const admitted = deferred || orderedTools.has(name) ? admission() : undefined;
          const rejected = (card: boolean, message: string) =>
            name === 'send_message'
              ? new MessageRejectedError(
                  card ? 'invalid_presentation' : 'invalid_arguments',
                  message,
                )
              : new Error(message);
          const run = () =>
            guard(
              name,
              params,
              async () => {
                if (!deferred && !Value.Check(parameters, params)) {
                  const error = Value.Errors(parameters, params).First();
                  const schema =
                    error &&
                    {
                      NodPresentation: presentationInputSchema,
                      NodPickPresentation: presentationInputSchema,
                      NodSourceRead: sourceReadSchema,
                      NodProactiveIssue: proactiveUpdateSchema,
                    }[error.schema[Kind]];
                  if (schema) {
                    const isCard =
                      error.schema[Kind] === 'NodPresentation' ||
                      error.schema[Kind] === 'NodPickPresentation';
                    const parsed = schema.safeParse(
                      isCard ? normalizePresentationInput(error.value) : error.value,
                    );
                    if (error.schema[Kind] === 'NodPickPresentation' && parsed.success)
                      throw rejected(
                        true,
                        'ask_user presentation must be items, compare, or flights. Send other cards with send_message.',
                      );
                    const issues = new Map<string, string>();
                    for (const issue of parsed.success ? [] : parsed.error.issues) {
                      const at = [error.path, ...issue.path].join('/');
                      if (!issues.has(at) && issues.size < 5) issues.set(at, issue.message);
                    }
                    if (issues.size) {
                      const problem = [...issues]
                        .map(([at, message]) => `${at}: ${message}`)
                        .join('; ');
                      const textOnly = progress.rejected(name)
                        ? withoutCard(error, params)
                        : undefined;
                      if (textOnly && Value.Check(parameters, textOnly))
                        return withNote(
                          await execute(textOnly),
                          `The message was delivered with the card's content as plain text, because the card was still invalid at ${problem}. Do not send it again. Read visual-replies before the next card.`,
                        );
                      throw rejected(
                        isCard,
                        `Invalid ${name} arguments at ${problem}${isCard ? `. Correct the presentation and call ${name} again; read visual-replies for its current schema.` : ''}`,
                      );
                    }
                  }
                  throw rejected(
                    false,
                    `Invalid ${name} arguments${error ? ` at ${error.path || '/'}: ${error.message}` : ''}.`,
                  );
                }
                return execute(params);
              },
              { execution: turn.execution, nested: Boolean(options?.nested), tracker },
            );
          return admitted ? admissions.run(admitted.gate, run).finally(admitted.settle) : run();
        },
      };
    });
}

export async function runHelper(run: HelperRun, title: string, instruction: string) {
  const {
    assertActive,
    execution,
    workspace,
    sandboxTool,
    context,
    agent,
    helper,
    bind,
    shared,
    stopped,
    overBudget,
    countUsage,
    children,
    dependencies,
    computer,
    signal,
  } = run;
  assertActive();
  const runId = randomUUID();
  const childBrowser = runId;
  const source: ExecutionScope = {
    ...execution,
    runId,
    parentRunId: execution.runId,
    browserId: childBrowser,
  };
  const childPath = `${workspace.path}/.nod/runs/${runId}`;
  const childWorkspace = withFolders(workspace, workspace.path, [childPath]);
  let browsed = false;
  let answer = '';
  let partialAnswer = '';
  let draftText = '';
  let partialFresh = false;
  let draftFresh = false;
  const childFindings: string[] = [];
  let failure: string | undefined;
  let incomplete = false;
  let completed = false;
  const childProgress = toolProgress();
  let childSteps = 0;
  let capped = false;
  let childTimedOut = false;
  const runChildTool = async (name: string, run: () => Promise<AgentToolResult>) => {
    if (childTimedOut) throw new Error('The helper reached its time limit.');
    if (capped) throw new Error('No tool steps are left. Answer now with what you found.');
    partialFresh = draftFresh = false;
    const result = await run();
    const text = result.content
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n')
      .trim();
    if (text) {
      childFindings.push(`${name}: ${shorten(text, 1_500)}`);
      if (childFindings.length > maxChildSteps) childFindings.shift();
    }
    return result;
  };
  const collectedAnswer = () =>
    answer.trim() ||
    (draftFresh && draftText.trim()) ||
    (partialFresh && partialAnswer.trim()) ||
    (childFindings.length
      ? `Partial findings before stopping:\n${childFindings.join('\n\n')}`
      : '') ||
    partialAnswer.trim() ||
    draftText.trim();
  const childTool = sandboxTool(source, childPath, childProgress);
  let child: AgentSession | undefined;
  await context.emit('agent_start', title, { execution: source });
  assertActive();
  const childTimer = setTimeout(() => {
    childTimedOut = true;
    void Promise.resolve()
      .then(() => child?.abort())
      .catch(() => {});
  }, childTimeoutMs);
  childTimer.unref?.();
  try {
    child = await agent.open({
      ...source,
      ...((context.delegateModel ?? context.model)
        ? { model: context.delegateModel ?? context.model }
        : {}),
      ...(context.modelChosen ? {} : { lighterEffort: true }),
      automatic: Boolean(context.automatic),
      ephemeral: true,
      ...helper,
      tools: bind(
        { ...shared, execution: source },
        async () => {
          browsed = true;
        },
        childProgress,
      ).map((tool) => ({
        ...tool,
        execute: (params, options) => runChildTool(tool.name, () => tool.execute(params, options)),
      })),
      workspace: { ...childWorkspace, path: childPath },
      timeZone: context.timeZone,
      runTool: (name, params, run, options) =>
        runChildTool(name, () => childTool(name, params, run, options)),
      shouldStop: (results) => {
        if (stopped() || childTimedOut || overBudget() || childProgress.stopped(results) || capped)
          return true;
        if (results?.length) capped = ++childSteps >= maxChildSteps;
        return false;
      },
      nextMessages: async () =>
        capped
          ? [
              {
                text: 'This is your final call. Report the findings and limits now. No tool steps remain.',
                images: [],
              },
            ]
          : [],
      onEvent: (event) => {
        countUsage(event);
        if (event.type === 'message_start') {
          draftText = '';
          draftFresh = true;
        }
        if (event.type === 'text_delta') draftText += event.text;
        if (event.type === 'message_end') {
          if (draftText.trim()) {
            partialAnswer = draftText.trim();
            partialFresh = draftFresh && !event.beforeTool;
          }
          draftText = '';
          draftFresh = false;
          if (event.status === 'incomplete') incomplete = true;
        }
        if (event.type === 'final') {
          answer = event.text;
          draftText = '';
        }
        if (event.type === 'error') failure = event.message;
        if (
          event.type === 'final' ||
          (event.type === 'message_end' && event.status === 'succeeded')
        ) {
          failure = undefined;
          incomplete = false;
        }
      },
    });
    children.add(child);
    assertActive();
    if (!childTimedOut)
      await child.prompt(
        `${currentUserTime(context.timeZone)}\nYour directory is ${childPath}.\n${title}\n${instruction}`,
        [],
      );
    const childFailure = childProgress.failure(dependencies.redactError ?? String);
    if (childFailure) throw childFailure;
    if (childTimedOut && !stopped()) {
      completed = true;
      return (
        collectedAnswer() ||
        `Timed out after ${Math.round(childTimeoutMs / 1000)}s while working on "${title}". Use what other subagents found or try one quick lookup.`
      );
    }
    if (failure) throw new Error(`The subagent model request failed: ${failure}`);
    if (incomplete) throw new Error('The subagent response was incomplete.');
    assertActive();
    completed = true;
  } finally {
    clearTimeout(childTimer);
    if (child) children.delete(child);
    await Promise.resolve()
      .then(() => child?.dispose())
      .catch(() => {});
    if (browsed) await computer.discard(childBrowser).catch(() => {});
    await context
      .emit(completed ? 'agent_complete' : stopped() ? 'agent_cancelled' : 'agent_failed', title, {
        execution: source,
      })
      .catch(() => {});
  }
  signal.throwIfAborted();
  return collectedAnswer() || 'The subagent finished without an answer.';
}
