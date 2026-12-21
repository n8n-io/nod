import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { EyeOff } from 'lucide-react';
import { connectToServer, sessionStore } from '../lib/session';
import { BrandMark } from './brand';
import { Button, Field, Input, Notice } from '../ui/controls';

export function ServerAccess({ onConnected }: { onConnected(): Promise<boolean> }) {
  const { t } = useTranslation('settings');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setError('');
    const failure = await connectToServer(key, onConnected);
    if (failure) setError(failure);
    else setKey('');
    setBusy(false);
  }
  return (
    <main className="server-access-page">
      <form
        method="post"
        className="server-access"
        aria-labelledby="server-access-title"
        onSubmit={(event) => void connect(event)}
      >
        <header className="server-access-header">
          <BrandMark />
          <h1 id="server-access-title">{t('apps.connectToNod')}</h1>
          <p>{t('apps.serverIntro')}</p>
        </header>
        <Field label={t('apps.tokenLabel')} hint={t('apps.tokenHint')}>
          <Input
            type="password"
            autoComplete="current-password"
            name="token"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            required
            disabled={busy}
          />
        </Field>
        {error && <Notice>{error}</Notice>}
        <Button type="submit" disabled={busy || !key.trim()}>
          {busy ? t('apps.connecting') : t('apps.connect')}
        </Button>
        <p className="server-access-note">
          {t('apps.tokenPrivate')}{' '}
          <a
            className="ob-link"
            href="https://nod.n8n.io/docs/deploy/self-host/"
            target="_blank"
            rel="noreferrer"
          >
            {t('apps.selfHostGuide')}
          </a>
        </p>
      </form>
    </main>
  );
}

export function AccessTemplate() {
  return (
    <>
      <template id="access">
        <ServerAccess onConnected={sessionStore.refresh} />
      </template>
      <template id="hide-token">
        <EyeOff size={18} aria-hidden="true" />
      </template>
      <template id="access-error">
        <Notice>{null}</Notice>
      </template>
    </>
  );
}
