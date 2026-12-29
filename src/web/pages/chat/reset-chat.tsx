import { useState } from 'react';
import { ArrowCounterClockwiseIcon } from '../../ui/common-icons';
import { Button } from '../../ui/button';
import {
  AlertDialog,
  AlertDialogTrigger,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../../ui/dialog';
import { Notice } from '../../ui/notice';
import { Tooltip } from '../../ui/tooltip';
import { errorMessage } from '../../lib/api';
import { useTranslation } from 'react-i18next';

export function ResetChat({ onReset }: { onReset(): Promise<unknown> }) {
  const { t } = useTranslation('common');

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function reset() {
    setBusy(true);
    setError('');
    try {
      await onReset();
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={(value) => !busy && setOpen(value)}>
      <Tooltip content={t('common:chat.resetTooltip')}>
        <AlertDialogTrigger
          render={
            <Button
              variant="ghost"
              square
              aria-label={t('common:chat.resetTooltip')}
              onClick={() => setError('')}
            />
          }
        >
          <ArrowCounterClockwiseIcon size="nav" />
        </AlertDialogTrigger>
      </Tooltip>
      <DialogContent>
        <DialogTitle>{t('common:chat.resetTitle')}</DialogTitle>
        <DialogDescription>
          {t('common:chat.resetBody')}
          <span>{t('common:chat.resetBody2')}</span>
        </DialogDescription>
        {error && <Notice kind="error">{error}</Notice>}
        <DialogActions>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            {t('common:cancel')}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void reset()}>
            {busy ? t('common:chat.resetting') : t('common:chat.resetTooltip')}
          </Button>
        </DialogActions>
      </DialogContent>
    </AlertDialog>
  );
}
