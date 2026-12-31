import { useState } from 'react';
import { Button } from '../ui/button';
import {
  AlertDialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../ui/dialog';
import { Notice } from '../ui/notice';
import Select, { type SelectOption } from '../ui/select';
import { SettingRow } from '../ui/setting-row';
import { errorMessage } from '../lib/api';
import type { ToolOutputRetentionDays } from '../../shared/account';
import { useTranslation } from 'react-i18next';

export function ToolOutputRetention({
  days,
  disabled,
  onSave,
}: {
  days: ToolOutputRetentionDays;
  disabled: boolean;
  onSave(days: ToolOutputRetentionDays): Promise<unknown>;
}) {
  const { t } = useTranslation('common');
  const choices: readonly SelectOption<`${ToolOutputRetentionDays}`>[] = [
    { value: '0', label: t('settings:analytics.never') },
    { value: '7', label: t('settings:analytics.afterDays', { count: 7 }) },
    { value: '30', label: t('settings:analytics.afterDays', { count: 30 }) },
    { value: '90', label: t('settings:analytics.afterDays', { count: 90 }) },
  ];
  const [next, setNext] = useState(days);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(value: ToolOutputRetentionDays) {
    setBusy(true);
    setError('');
    try {
      await onSave(value);
      setConfirming(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function choose(value: ToolOutputRetentionDays) {
    if (value === days) return;
    setNext(value);
    setError('');
    if (value > 0 && (days === 0 || value < days)) setConfirming(true);
    else void save(value);
  }

  function cancel() {
    if (busy) return;
    setConfirming(false);
    setError('');
  }

  return (
    <section className="account-region">
      <SettingRow
        label={t('settings:analytics.savedToolOutputs')}
        description={t('settings:analytics.savedToolOutputsDescription')}
      >
        <Select
          options={choices}
          value={`${days}`}
          disabled={disabled || busy}
          aria-label={t('settings:analytics.savedToolOutputs')}
          onValueChange={(value) => choose(Number(value) as ToolOutputRetentionDays)}
        />
      </SettingRow>
      {error && !confirming && <Notice onDismiss={() => setError('')}>{error}</Notice>}
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) cancel();
        }}
      >
        <DialogContent>
          <DialogTitle>{t('settings:analytics.deleteOlderTitle')}</DialogTitle>
          <DialogDescription>
            {t('settings:analytics.deleteOlderBody', { count: next })}
          </DialogDescription>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button variant="ghost" disabled={busy} onClick={cancel}>
              {t('common:cancel')}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void save(next)}>
              {busy ? t('settings:dialog.saving') : t('settings:analytics.deleteOutputs')}
            </Button>
          </DialogActions>
        </DialogContent>
      </AlertDialog>
    </section>
  );
}
