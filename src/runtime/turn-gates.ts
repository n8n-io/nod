import type { AsyncLocalStorage } from 'node:async_hooks';
import type { AgentSessionOptions, RuntimeContext } from '../ports/agent.ts';
import { appConfirmation } from '../ports/agent.ts';
import type { Computer } from '../ports/computer.ts';
import { splitQuestion } from '../shared/answer-choices.ts';
import type { ExecutionScope } from '../shared/execution.ts';
import type { turnGuard } from './turn-guard.ts';
import type { TurnState } from './turn-state.ts';
import { confirmationNotice, untilAborted, type toolProgress } from './turn-tools.ts';
import type { Turn } from './turn.ts';

export function turnGates({
  state,
  context,
  computer,
  browserId,
  speaks,
  admissions,
  abortSession,
}: {
  state: TurnState;
  context: RuntimeContext;
  computer: Computer;
  browserId: string;
  speaks: boolean;
  admissions: AsyncLocalStorage<{
    asked: boolean;
    admit(asks: boolean, read?: boolean): Promise<void>;
  }>;
  abortSession(): void;
}) {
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
  return { answerFirst, readFirst, pause, confirm };
}

export function turnAdmission({
  answerFirst,
  readFirst,
  guard,
  assertActive,
  signal,
  progress,
}: {
  answerFirst(question?: boolean): void;
  readFirst(): Promise<void>;
  guard: ReturnType<typeof turnGuard>;
  assertActive(): void;
  signal: AbortSignal;
  progress: ReturnType<typeof toolProgress>;
}) {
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
  return { admission, sandboxTool };
}
