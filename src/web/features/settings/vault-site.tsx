import { useEffect, useState } from 'react';
import { vaultActivitySchema, type VaultActivity } from '../../../shared/vault-activity-entries';
import { apiRead, errorMessage } from '../../lib/api';
import { VaultActivityPages } from './vault-activity';
import { Notice } from '../../ui/notice';
import '../../components/vault-details.css';

export function VaultSiteAccess({ origin }: { origin: string }) {
  const [activity, setActivity] = useState<VaultActivity | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setActivity(null);
    setError('');
    void apiRead(`/api/vault/activity?origin=${encodeURIComponent(origin)}`, vaultActivitySchema, {
      signal: controller.signal,
    })
      .then((history) => {
        if (!controller.signal.aborted) setActivity(history);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [origin]);

  return (
    <>
      {error && <Notice>{error}</Notice>}
      {activity?.entries.length ? (
        <section className="vault-site-activity" aria-label="Activity">
          <div className="statement">
            <VaultActivityPages activity={activity} origin={origin} />
          </div>
        </section>
      ) : null}
    </>
  );
}
