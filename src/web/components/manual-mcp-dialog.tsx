import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import Select from '../ui/select';
import './app-discovery-dialog.css';
import { useTranslation } from 'react-i18next';

const authOptions = [
  { value: 'oauth', label: 'settings:apps.mcpAuthBrowser' },
  { value: 'bearer', label: 'settings:apps.mcpAuthToken' },
  { value: 'x-api-key', label: 'settings:apps.mcpAuthApiKey' },
];

export function ManualMcpDialog({
  onClose,
  onCreated,
  returnFocus,
}: {
  onClose(): void;
  onCreated(id: string): void;
  returnFocus(): HTMLElement | null;
}) {
  const { t } = useTranslation('common');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [auth, setAuth] = useState('oauth');
  const request = useRef<AbortController | null>(null);
  const continuing = useRef(false);
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const values = new FormData(event.currentTarget);
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setError('');
    try {
      const result = await api<{ id: string }>('/api/apps/mcp', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(values)),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      continuing.current = true;
      onCreated(result.id);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="app-discovery-dialog"
        aria-busy={saving}
        finalFocus={() => (continuing.current ? false : (returnFocus() ?? false))}
      >
        <DialogTitle>{t('settings:apps.mcpTitle')}</DialogTitle>
        <DialogDescription>{t('settings:apps.mcpDescription')}</DialogDescription>
        <form onSubmit={(event) => void submit(event)} autoComplete="off">
          <Field label={t('settings:apps.mcpName')}>
            <Input
              name="name"
              placeholder={t('settings:apps.mcpNamePlaceholder')}
              required
              maxLength={80}
              disabled={saving}
            />
          </Field>
          <Field label={t('settings:apps.mcpServerUrl')}>
            <Input
              name="endpoint"
              placeholder="https://example.com/mcp"
              required
              maxLength={2048}
              spellCheck={false}
              disabled={saving}
            />
          </Field>
          <Field label={t('settings:apps.mcpAuthentication')}>
            <Select
              name="auth"
              options={authOptions.map((option) => ({ ...option, label: t(option.label) }))}
              value={auth}
              onValueChange={setAuth}
              disabled={saving}
            />
          </Field>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button type="submit" disabled={saving}>
              {saving ? t('settings:apps.mcpChecking') : t('settings:apps.mcpContinue')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
