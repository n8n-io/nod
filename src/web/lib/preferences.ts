import type { AccountPreferences } from '../../shared/account';
import { webText } from './web-text';
import { api } from './api';
import { syncDateFormat } from './date-format';
import { pageDataCache } from './page-data-cache';
import { sessionStore } from './session';
import i18n from './i18n';

let writes: Promise<unknown> = Promise.resolve();
let writesEpoch = -1;

function currentEpoch() {
  const epoch = sessionStore.getSnapshot().epoch;
  if (writesEpoch !== epoch) {
    writesEpoch = epoch;
    writes = Promise.resolve();
  }
  return epoch;
}

export function savePreferences(
  change: Partial<AccountPreferences>,
  signal?: AbortSignal,
  source?: 'automatic',
) {
  const epoch = currentEpoch();
  function checkAccount() {
    signal?.throwIfAborted();
    if (epoch !== sessionStore.getSnapshot().epoch)
      throw new DOMException(
        webText('session.accountChanged', i18n.t('common:session.accountChanged')),
        'AbortError',
      );
  }
  const write = writes
    .catch(() => {})
    .then(async () => {
      checkAccount();
      const saved = await api<AccountPreferences>('/api/preferences', {
        method: 'PATCH',
        signal,
        ...(source ? { headers: { 'x-nod-settings-source': source } } : {}),
        body: JSON.stringify(change),
      });
      checkAccount();
      void syncDateFormat(saved);
      pageDataCache.update<AccountPreferences>('/api/preferences', () => saved);
      return saved;
    });
  writes = write;
  return write;
}
