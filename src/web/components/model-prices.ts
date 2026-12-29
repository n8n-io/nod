import type { ModelChoice, ModelProvider, WorkUsage } from '../../shared/models';
import { canReuseWorkCost, repriceUsd } from '../../shared/models';
import { money } from '../lib/money';

export const listsPrices = (provider: ModelProvider) =>
  provider === 'openrouter' || provider === 'hostinger' || provider === 'bifrost';

const modelPrice = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumSignificantDigits: 4,
});

export function tokenPrice(pricing: ModelChoice['pricing']) {
  return pricing === 'variable'
    ? 'Price varies'
    : !pricing
      ? 'Price unavailable'
      : pricing.input === 0 && pricing.output === 0 && !pricing.cacheRead && !pricing.cacheWrite
        ? 'Free tokens'
        : `${modelPrice.format(pricing.input)} in · ${modelPrice.format(pricing.output)} out / 1M`;
}

export function workPrice(usage: WorkUsage | undefined, model: ModelChoice | undefined) {
  const spent = usage ? usage.agentUsd + usage.otherUsd : 0;
  if (!usage || spent <= 0 || !model) return null;
  if (canReuseWorkCost(usage, model.id, model.pricing)) return money(spent);
  const value = repriceUsd(usage, model.pricing, model.audio);
  return value === null ? 'No price' : `≈ ${money(value)}`;
}
