import type { TFunction } from 'i18next';
import type { VaultActivityEntry, VaultActivityReason } from './contracts';

export function vaultReasonText(reason: VaultActivityReason, t: TFunction<'common'>): string {
  return t(`vaultReason.${reason}`);
}

function formatMoney(amount: { minor: number; currency: string }, locale?: string) {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: amount.currency });
  return format.format(amount.minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

export function vaultActivityTitle(
  entry: VaultActivityEntry,
  locale: string | undefined,
  t: TFunction<'common'>,
) {
  const money = entry.amount ? formatMoney(entry.amount, locale) : undefined;
  const where = entry.origin ? siteTranslated(entry.origin, t) : t('vaultActivity.website');
  const card = entry.itemKind === 'card';
  switch (entry.action) {
    case 'card':
      return money
        ? t('vaultActivity.cardAmount', { amount: money, where })
        : t('vaultActivity.card', { where });
    case 'uncertain':
      return t('vaultActivity.uncertain', { where });
    case 'permission':
      return card ? t('vaultActivity.permissionCard') : t('vaultActivity.permission', { where });
    case 'reveal':
      return card ? t('vaultActivity.revealCard') : t('vaultActivity.reveal', { where });
    case 'session':
      return t('vaultActivity.session', { where });
    case 'code':
      return t('vaultActivity.code', { where });
    case 'held':
      return card ? t('vaultActivity.heldCard', { where }) : t('vaultActivity.held', { where });
    case 'asked':
      if (!card) return t('vaultActivity.asked', { where });
      return money
        ? t('vaultActivity.askedCardAmount', { amount: money, where })
        : t('vaultActivity.askedCard', { where });
    default:
      return t('vaultActivity.login', { where });
  }
}

function siteTranslated(origin: string, t: TFunction<'common'>) {
  try {
    return new URL(origin).host.replace(/^www\./, '');
  } catch {
    return t('vaultActivity.website');
  }
}
