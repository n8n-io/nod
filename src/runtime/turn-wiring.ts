import type { AgentTool, RuntimeContext, SkillLibrary } from '../ports/agent.ts';
import type { Computer, Workspace } from '../ports/computer.ts';
import {
  compactOwnerContext,
  helperPrompt,
  observerGuide,
  ownerContext,
  systemPrompt,
} from './prompt.ts';
import { bindTools, runHelper, type HelperRun, type ToolBinding } from './tool-binding.ts';
import { connectedTools } from './tools.ts';
import type { Turn } from './turn.ts';
import { turnAdmission } from './turn-gates.ts';
import { sharedTurn } from './turn-shared.ts';
import { childTimeoutMs, maxChildSteps } from './turn-tools.ts';

type Wiring = Omit<Parameters<typeof sharedTurn>[0], 'browser'> &
  Parameters<typeof turnAdmission>[0] &
  Pick<
    ToolBinding,
    'progress' | 'skills' | 'dependencies' | 'assertActive' | 'guard' | 'admissions'
  > &
  Pick<
    HelperRun,
    'execution' | 'agent' | 'overBudget' | 'countUsage' | 'children' | 'dependencies'
  > & {
    context: RuntimeContext;
    dependencies: { skills?: SkillLibrary };
    computer: Computer;
    workspace: ReturnType<Workspace['open']>;
    catalog: Parameters<typeof connectedTools>[1];
    browserId: string;
  };

export function turnWiring({
  state,
  context,
  dependencies,
  agent,
  computer,
  skills,
  execution,
  signal,
  browserId,
  progress,
  admissions,
  nestedCalls,
  appOutages,
  failedEmails,
  sites,
  catalog,
  workspace,
  answerFirst,
  readFirst,
  deliverReply,
  pause,
  confirm,
  overBudget,
  countUsage,
  children,
  guard,
  assertActive,
}: Wiring) {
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
  return { system, owner, compactInstructions, tools, sandboxTool };
}
