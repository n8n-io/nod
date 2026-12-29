import type { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type {
  AgentToolResult,
  RuntimeContext,
  RuntimeObservation,
  RuntimeResult,
  SkillLibrary,
  ToolFailureReason,
} from '../ports/agent.ts';
import { BrowserActionError } from '../ports/computer.ts';
import { ScheduledAppReadError, ScheduledEmailError } from '../ports/integrations.ts';
import type { ExecutionScope, WorkspaceCommandRecord } from '../shared/execution.ts';
import { localResultTimes } from './time-context.ts';
import type { ReplyDelivery } from './turn.ts';
import type { TurnState } from './turn-state.ts';
import { delimit } from './untrusted.ts';
import {
  classifyToolFailure,
  type toolProgress,
  browserTools,
  confirmationNotice,
  fallbackTools,
  reportingTools,
  reportingTaskActions,
  limitActions,
  handedOffTools,
  dollars,
  delimitedTools,
  webTarget,
  textResult,
  commandOutput,
  isToolResult,
  untilAborted,
} from './turn-tools.ts';

interface GuardTurn {
  state: TurnState;
  context: RuntimeContext;
  dependencies: { redactError?(text: string): string; redactCommand?(text: string): string };
  skills: SkillLibrary | undefined;
  execution: ExecutionScope;
  progress: ReturnType<typeof toolProgress>;
  coordinator: boolean;
  signal: AbortSignal;
  sites: Map<string, string>;
  failedEmails: Map<string, { unsent: boolean; reason: string }>;
  activeToolCalls: Set<Promise<unknown>>;
  nestedCalls: AsyncLocalStorage<boolean>;
  requestRevision(): number;
  stopped(): boolean;
  status(): RuntimeResult['status'];
  pendingReplies(): Promise<void>;
  checkInPlan(): number;
  assertActive(): void;
  overBudget(): boolean;
  scheduleBlocked(): string | undefined;
  spill(text: string): Promise<string>;
  observe(event: RuntimeObservation): void;
  appName(name: string, params: unknown): string | undefined;
  learnComputerApps(params: unknown, output: unknown): void;
}

interface GuardCall extends GuardTurn {
  name: string;
  params: unknown;
  nested: boolean;
  source: ExecutionScope;
  tracker: ReturnType<typeof toolProgress>;
  label: string;
  revision: number;
}

type FinalReply = { intent?: unknown; scheduleCompleted?: unknown } | null;

function refuseProactive({ context, name, params, overBudget }: GuardCall) {
  if (context.proactivity) {
    const safe =
      name === 'read_source' ||
      name === 'proactive_issue' ||
      name === 'task' ||
      (name === 'ask_user' && overBudget()) ||
      (name === 'memory' &&
        ['memory_read', 'memory_find', 'history_search', 'notification_preferences_get'].includes(
          String((params as { action?: unknown })?.action),
        ));
    if (!safe)
      throw new Error(
        'This tool is unavailable in proactive work. Only supported reads and private preparation are allowed.',
      );
  }
}

function refuseLimits({
  state,
  context,
  execution,
  coordinator,
  name,
  params,
  source,
  revision,
  overBudget,
  checkInPlan,
}: GuardCall) {
  if (
    coordinator &&
    name !== 'codemode' &&
    state.taskStartRevision === revision &&
    !state.owed.length &&
    !handedOffTools.has(name)
  )
    throw new Error(
      'Not run: this request is already handed to a task, which does this work. Do not repeat it in chat. Start a task for any other request, or end the turn.',
    );
  if (
    context.spendingLimitReached &&
    name !== 'codemode' &&
    !reportingTools.has(name) &&
    !(name === 'nod' && limitActions.has(String((params as { action?: unknown })?.action)))
  )
    throw new Error(
      `The owner's ${dollars(context.spendingLimitReached.monthlyUsd)} monthly spending limit is reached, so only changing spending limits and replying work now.`,
    );
  if (
    overBudget() &&
    name !== 'codemode' &&
    !reportingTools.has(name) &&
    !(name === 'task' && reportingTaskActions.has(String((params as { action?: unknown }).action)))
  ) {
    if (source === execution) state.checkInBlocked = true;
    throw new Error(
      `This work has passed the ${dollars(context.checkIn!.budgetUsd)} check-in since the owner's last message.${checkInPlan() >= 0.005 ? ' Some of it is ChatGPT plan usage counted at API prices, which costs the owner nothing extra; write {plan} where you state that part.' : ''} Do no more work now. Call ask_user to state the cost and what continuing would do, then ask whether to keep going. Write {spent} exactly where the question states what this work has used; Nod puts in the current amount when it asks. Follow the shared reporting rules for any result you include.`,
    );
  }
}

function startCall({
  dependencies,
  skills,
  sites,
  name,
  params,
  source,
  label,
  observe,
  appName,
}: GuardCall) {
  const id = randomUUID();
  const started = performance.now();
  const action = (params as { action?: unknown } | null)?.action;
  const eventLabel =
    ((name === 'browser' || name === 'chrome' || name === 'computer') &&
      typeof action === 'string') ||
    (name === 'skills' && (action === 'save' || action === 'patch'))
      ? `${label} ${String(action)}`
      : label;
  const redactCommand = name === 'bash' ? dependencies.redactCommand : undefined;
  const commandLine = (params as { command?: unknown } | null)?.command;
  const command =
    redactCommand && typeof commandLine === 'string'
      ? redactCommand(commandLine).slice(0, 4000)
      : undefined;
  const event = (record?: WorkspaceCommandRecord) => {
    const web = webTarget(
      name,
      params,
      dependencies.redactError ?? String,
      (skill) =>
        skill.startsWith('mcp__') ||
        Boolean(skills?.core?.includes(skill)) ||
        Boolean(skills?.catalog.some((item) => item.name === skill)),
    );
    const site =
      name === 'chrome'
        ? (web.site ?? sites.get(`${source.browserId}:chrome`))
        : browserTools.has(name) && sites.has(source.browserId)
          ? sites.get(source.browserId)
          : (appName(name, params) ?? web.site);
    return {
      execution: source,
      callId: id,
      ...(site ? { site } : {}),
      ...(web.detail ? { detail: web.detail } : {}),
      ...(record && command !== undefined ? { command: record } : {}),
    };
  };
  const end = (fields: {
    status: 'succeeded' | 'failed' | 'cancelled';
    output?: unknown;
    error?: string;
    failure?: ToolFailureReason;
  }) =>
    observe({
      execution: source,
      type: 'tool_end',
      id,
      name,
      ...fields,
      finishedAt: new Date().toISOString(),
      durationMs: performance.now() - started,
    });
  observe({
    execution: source,
    type: 'tool_start',
    id,
    name,
    input: params,
    startedAt: new Date().toISOString(),
  });
  const catalogResult =
    name === 'manage_apps' && (params as { action?: unknown })?.action === 'discover';
  return { action, eventLabel, redactCommand, command, event, end, catalogResult };
}

function refuseScheduleReply(
  { state, failedEmails, scheduleBlocked }: GuardCall,
  reply: FinalReply,
) {
  if (reply?.scheduleCompleted && failedEmails.size && !state.actedOutside)
    throw new Error(
      'scheduleCompleted was refused: an email in this run failed, and nothing after it could have delivered it. Reading a page, saving a draft or labelling mail does not replace the email. Send the final result without scheduleCompleted and do not say the email was sent.',
    );
  if (reply?.scheduleCompleted && (!state.fallbackSucceeded || reply.intent !== 'final'))
    throw new Error(
      'scheduleCompleted is only for a final result after an app, browser, web or workspace tool in this run fulfilled the schedule despite a failed app read or email.',
    );
  if (scheduleBlocked() && reply?.intent === 'final' && !reply.scheduleCompleted)
    throw new Error(
      'A failed app read blocked this scheduled run. Send a final result only with scheduleCompleted true after another tool fulfilled the schedule. Otherwise end without a final reply: Nod reports the failure to the owner.',
    );
}

function recordOutcome(
  {
    state,
    context,
    sites,
    name,
    params,
    source,
    revision,
    requestRevision,
    learnComputerApps,
  }: GuardCall,
  { reply, output, action }: { reply: FinalReply; output: unknown; action: unknown },
) {
  if (fallbackTools.has(name) && !(output as AgentToolResult | undefined)?.exitCode)
    state.fallbackSucceeded = true;
  if (name === 'computer') learnComputerApps(params, output);
  if (reply?.intent === 'final' && revision === requestRevision()) {
    if ((output as ReplyDelivery).delivered) {
      state.finalDelivered = true;
      state.scheduleCompleted = reply.scheduleCompleted === true;
    } else if ((output as ReplyDelivery).withheld && reply.scheduleCompleted === true)
      state.scheduleCompleted = true;
  }
  const taskAction = name === 'task' ? (params as { action?: unknown } | null)?.action : undefined;
  if (
    name === 'share_file' ||
    taskAction === 'finish' ||
    taskAction === 'stop' ||
    taskAction === 'update'
  )
    state.taskRecorded = true;
  if (
    name === 'share_file' ||
    (name === 'react_to_message' &&
      (params as { reaction?: unknown } | null)?.reaction &&
      (output as { status?: unknown } | undefined)?.status !== 'skipped')
  )
    state.acknowledged = true;
  const unsent =
    name === 'send_message' &&
    ((output as ReplyDelivery).withheld || (output as ReplyDelivery).quiet);
  if ((name === 'send_message' && !unsent) || name === 'create_audio') state.reported = true;
  if (unsent) state.lastNote = '';
  if (taskAction === 'start' || taskAction === 'reply') {
    if (taskAction === 'reply' || !context.scheduledRun) state.reported = true;
    state.taskStartRevision = revision;
    const request = (params as { request?: unknown }).request;
    state.owed = state.owed.filter((owedId) => owedId !== request);
  }
  const { commandOutput: fullOutput, ...toolResult } = isToolResult(output)
    ? output
    : textResult(output);
  if (name === 'chrome' && typeof output === 'object' && output !== null) {
    const record = output as { url?: unknown; host?: unknown };
    const chromeHost =
      typeof record.host === 'string' && record.host
        ? record.host.replace(/^www\./, '')
        : typeof record.url === 'string' && URL.canParse(record.url)
          ? new URL(record.url).hostname.replace(/^www\./, '')
          : undefined;
    if (chromeHost) sites.set(`${source.browserId}:chrome`, chromeHost);
  }
  const notSaved =
    name === 'skills' &&
    (action === 'save' || action === 'patch') &&
    typeof output === 'object' &&
    output !== null &&
    (output as { status?: unknown }).status === 'not_saved';
  return { fullOutput, toolResult, notSaved };
}

function dressResult(
  { context, name, nested }: GuardCall,
  {
    output,
    toolResult,
    catalogResult,
  }: { output: unknown; toolResult: AgentToolResult; catalogResult: boolean },
) {
  let result = toolResult;
  const notice =
    output === confirmationNotice ||
    (name === 'browser_run' &&
      typeof output === 'object' &&
      output !== null &&
      Object.keys(output).join() === 'steps,stopped,result' &&
      (output as { result?: unknown }).result === confirmationNotice);
  if (!nested && !notice && (delimitedTools.has(name) || name.startsWith('mcp__') || catalogResult))
    result = delimit(
      name,
      result,
      name === 'apps' ||
        name === 'computer' ||
        name === 'chrome' ||
        name === 'proactive_issue' ||
        name === 'codemode' ||
        name.startsWith('mcp__')
        ? context.timeZone
        : undefined,
    );
  else if (!nested && !notice) {
    const times = localResultTimes(
      result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])),
      context.timeZone,
    );
    if (times) result = { ...result, content: [{ type: 'text', text: times }, ...result.content] };
  }
  return result;
}

function failedCall(
  { state, context, signal, name, params, stopped, status }: GuardCall,
  {
    error,
    failure,
    browserFailure,
  }: { error: unknown; failure: string; browserFailure: string | undefined },
): AgentToolResult {
  if (
    !signal.aborted &&
    error instanceof ScheduledAppReadError &&
    (error.refused || context.scheduledRun)
  ) {
    if (error.refused) {
      state.scheduledReadFailure = failure;
      state.fallbackSucceeded = false;
      state.scheduleCompleted = false;
    } else if ((params as { action?: unknown } | null)?.action === 'SEARCH_TOOLS') {
      state.appSearchFailure = failure;
    } else {
      state.appReadFailure ??= failure;
    }
    throw new Error(
      `${failure}\n${error.refused ? 'Continue with any available fallback.' : 'Correct the call or read another source; the run fails if no app read succeeds, or if an app that is down stays unread and the owner gets no message.'} If you fulfill the schedule another way, use send_message with intent "final" and scheduleCompleted true. Use empty text if no reply is needed. If this failure still prevents completion, end without a final reply: Nod marks the run failed, tells the owner why, and does not retry it.`,
    );
  }
  if (!signal.aborted && error instanceof ScheduledEmailError) {
    state.fallbackSucceeded = false;
    state.actedOutside = false;
    state.scheduleCompleted = false;
    throw new Error(
      `${failure}\n${error.unsent ? (error.outage ? 'Nod already waited and tried again, so do not send it again now.' : 'Correct the call before you send it again.') : 'Do not send it again.'} Unless this email is sent in this run, Nod marks the run failed and tells the owner why. Tell the owner what you prepared, and do not say the email was sent. If another tool then does what the schedule asks for, use send_message with intent "final" and scheduleCompleted true.`,
    );
  }
  if (
    !signal.aborted &&
    !stopped() &&
    status() === 'succeeded' &&
    name === 'browser' &&
    (params as { action?: unknown }).action === 'click' &&
    error instanceof BrowserActionError &&
    error.code === 'browser_click_intercepted'
  )
    return textResult({ status: 'blocked', code: error.code, message: browserFailure });
  throw new Error(failure);
}

export function turnGuard(turn: GuardTurn) {
  const {
    state,
    context,
    dependencies,
    execution,
    progress,
    signal,
    activeToolCalls,
    nestedCalls,
    requestRevision,
    stopped,
    pendingReplies,
    assertActive,
    spill,
  } = turn;
  const guard = (
    name: string,
    params: unknown,
    execute: () => Promise<unknown>,
    { nested = false, execution: source = execution, tracker = progress } = {},
  ): Promise<AgentToolResult> => {
    const label = name.replaceAll('_', ' ');
    const pending = (async () => {
      assertActive();
      const revision = requestRevision();
      const call = { ...turn, name, params, nested, source, tracker, label, revision };
      refuseProactive(call);
      if (
        context.taskContext &&
        context.currentLanguage &&
        !state.languageChecked &&
        name === 'send_message' &&
        (params as { intent?: unknown } | null)?.intent === 'final'
      ) {
        state.languageChecked = true;
        const latest = await context.currentLanguage().catch(() => undefined);
        if (latest?.owner && latest.owner.at > (context.conversationLanguage?.owner?.at ?? '')) {
          context.conversationLanguage = latest;
          throw new Error(
            `Not sent: the owner wrote again after this task started (${latest.owner.at}): ${JSON.stringify(latest.owner.text)}. Write this message in the language of that latest message unless it is too short to tell, then call send_message again.`,
          );
        }
      }
      refuseLimits(call);
      const { action, eventLabel, redactCommand, command, event, end, catalogResult } =
        startCall(call);
      let result: AgentToolResult;
      try {
        assertActive();
        await untilAborted(pendingReplies(), signal);
        assertActive();
        await context.emit(
          'tool_start',
          name === 'skills' || name === 'chrome' ? eventLabel : label,
          event({ command }),
        );
        assertActive();
        const reply =
          name === 'send_message'
            ? (params as { intent?: unknown; scheduleCompleted?: unknown } | null)
            : null;
        refuseScheduleReply(call, reply);
        const runNested = () => untilAborted(nestedCalls.run(nested, execute), signal);
        const output =
          (name === 'bash' || name === 'apps') && context.holdProgress
            ? await context.holdProgress(runNested)
            : await runNested();
        signal.throwIfAborted();
        const { fullOutput, toolResult, notSaved } = recordOutcome(call, { reply, output, action });
        result = toolResult;
        if (!stopped()) {
          const completed = event(
            redactCommand && {
              ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
              output: commandOutput(
                redactCommand,
                fullOutput ??
                  result.content
                    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                    .join('\n'),
              ),
            },
          );
          const { detail: _detail, ...silentCompleted } = completed;
          await context.emit(
            'tool_complete',
            notSaved ? label : eventLabel,
            notSaved ? silentCompleted : completed,
          );
        }
        result = dressResult(call, { output, toolResult, catalogResult });
        if (nested) tracker.record({ name });
        end({ status: 'succeeded', output: fullOutput === undefined ? output : toolResult });
      } catch (error) {
        if (!stopped())
          await context
            .emit(
              'tool_failed',
              eventLabel,
              event(
                redactCommand && {
                  output: commandOutput(
                    redactCommand,
                    error instanceof Error ? error.message : String(error),
                  ),
                },
              ),
            )
            .catch(() => {});
        const browserFailure = error instanceof BrowserActionError ? error.message : undefined;
        const failure = signal.aborted
          ? 'The action was cancelled.'
          : await spill(
              (dependencies.redactError ?? String)(
                browserFailure ?? (error instanceof Error ? error.message : String(error)),
              ),
            );
        if (nested && !signal.aborted) tracker.record({ name, error: failure });
        end({
          status: signal.aborted ? 'cancelled' : 'failed',
          error: failure,
          ...(!signal.aborted ? { failure: classifyToolFailure(name, error, failure) } : {}),
        });
        return failedCall(call, { error, failure, browserFailure });
      }
      signal.throwIfAborted();
      return result;
    })();
    activeToolCalls.add(pending);
    void pending.finally(() => activeToolCalls.delete(pending)).catch(() => {});
    return pending;
  };
  return guard;
}
