import { useEffect } from 'react';
import { preferencesSchema } from '../../shared/preferences';
import { savePreferences } from '../lib/preferences';
import { usePageData } from './use-page-data';

export function useBrowserTimeZone() {
  const { data } = usePageData('/api/preferences', preferencesSchema);
  const unset = data?.timeZone === null;
  useEffect(() => {
    if (unset)
      void savePreferences(
        { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        undefined,
        'automatic',
      ).catch(() => {});
  }, [unset]);
}
