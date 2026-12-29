import type { AsyncLocalStorage } from 'node:async_hooks';
import type { BrowserStep, RuntimeContext } from '../ports/agent.ts';
import type { Computer } from '../ports/computer.ts';
import {
  integrationResultSucceeded,
  ScheduledAppReadError,
  ScheduledEmailError,
  sendsEmail,
} from '../ports/integrations.ts';
import type { Presentation } from '../shared/presentation.ts';
import { endsWithNoReplyLine, isNoReplyMarker, isQuietReply } from '../shared/quiet-reply.ts';
import { stripToolMarkup, type turnReply } from './turn-reply.ts';
import type { TurnState } from './turn-state.ts';
import { dollars } from './turn-tools.ts';
import type { Turn } from './turn.ts';

export function sharedTurn({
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
}: {
  state: TurnState;
  context: RuntimeContext;
  dependencies: { redactError?(text: string): string };
  signal: AbortSignal;
  admissions: AsyncLocalStorage<{
    asked: boolean;
    admit(asks: boolean, read?: boolean): Promise<void>;
  }>;
  nestedCalls: AsyncLocalStorage<boolean>;
  appOutages: Map<string, string>;
  failedEmails: Map<string, { unsent: boolean; reason: string }>;
  sites: Map<string, string>;
  browser: Computer;
  answerFirst(question?: boolean): void;
  readFirst(): Promise<void>;
  deliverReply: ReturnType<typeof turnReply>['deliverReply'];
  pause: Turn['pause'];
  confirm: Turn['confirm'];
  overBudget(): boolean;
}) {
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
            if (ranAsRead) state.appReadSucceeded = true;
            else {
              state.appActed = true;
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
        if (action === 'schedule_record_observation') state.scheduleObserved = true;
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
      const shown = stripToolMarkup(text);
      if (
        context.scheduledRun &&
        !presentation &&
        !state.heldMarker &&
        (isQuietReply(shown) || endsWithNoReplyLine(shown)) &&
        !isNoReplyMarker(shown)
      ) {
        state.heldMarker = true;
        state.silenced = true;
        state.quietSends++;
        return { delivered: false, presentation: 'none', quiet: true, held: true } as const;
      }
      const delivery = await deliverReply(text, id, replyToMessageId, presentation, handoff);
      if (delivery.delivered && chat && !partial) {
        state.spoke = true;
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
            spent: dollars(state.checkInSpent),
            plan: dollars(Math.min(state.checkInPlan, state.checkInSpent)),
          }
        : undefined,
    confirm,
    visited: (browserId: string, url: string) => {
      const host = URL.parse(url)?.host;
      if (host) sites.set(browserId, host);
    },
  };
  return shared;
}
