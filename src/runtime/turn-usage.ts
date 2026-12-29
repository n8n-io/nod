import type { AgentEvent, RuntimeContext } from '../ports/agent.ts';
import type { TurnState } from './turn-state.ts';
import { dollars } from './turn-tools.ts';

export function turnUsage({
  state,
  context,
}: {
  state: TurnState;
  context: Pick<RuntimeContext, 'checkIn' | 'progress'>;
}) {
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
  return { overBudget, countUsage, checkInUsed };
}
