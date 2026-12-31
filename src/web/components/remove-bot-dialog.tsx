import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { botsChanged, type Bot } from '../lib/bots';
import { toast } from './bot-toast';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';
import { useTranslation } from 'react-i18next';

async function removeBot(id: string) {
  await api(`/api/bots/${id}`, { method: 'DELETE' });
  botsChanged();
}

export function RemoveBotDialog({ bot, onClose }: { bot: Bot; onClose(): void }) {
  const { t } = useTranslation('common');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await removeBot(bot.id);
      toast(t('settings:botPanel.removeDone', { name: bot.name }));
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent>
        <DialogTitle>{t('settings:botPanel.removeTitle', { name: bot.name })}</DialogTitle>
        <DialogDescription>{t('settings:botPanel.removeBody')}</DialogDescription>
        {error && <Notice kind="error">{error}</Notice>}
        <DialogActions>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common:cancel')}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
            {busy ? t('settings:botPanel.removing') : t('common:remove')}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
