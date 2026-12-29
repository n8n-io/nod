import { useEffect, useState } from 'react';
import { vaultActivitySchema, type VaultActivity } from '../../../shared/vault-activity-entries';
import { apiRead, errorMessage } from '../../lib/api';
import { VaultActivityPages } from './vault-activity';
import { Notice } from '../../ui/notice';
import '../../components/vault-details.css';

export function VaultCardPayments({ cardId }: { cardId: string }) {
  const [activity, setActivity] = useState<VaultActivity | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void apiRead(`/api/vault/activity?item=${encodeURIComponent(cardId)}`, vaultActivitySchema, {
      signal: controller.signal,
    })
      .then(setActivity)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [cardId]);

  return (
    <>
      {error && <Notice>{error}</Notice>}
      {activity?.entries.length ? (
        <section className="vault-site-activity" aria-label="Payments">
          <div className="statement">
            <VaultActivityPages activity={activity} item={cardId} />
          </div>
        </section>
      ) : null}
    </>
  );
}
