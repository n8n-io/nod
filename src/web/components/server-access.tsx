import { useState, type FormEvent } from 'react';
import { EyeSlashIcon } from '../ui/core-icons';
import { connectToServer, sessionStore } from '../lib/session';
import { BrandMark } from './brand';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { useTranslation } from 'react-i18next';
import '../lib/i18n';

export function ServerAccess({ onConnected }: { onConnected(): Promise<boolean> }) {
  const { t } = useTranslation('common');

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
          <h1 id="server-access-title">{t('settings:apps.connectToNod')}</h1>
          <p>{t('settings:apps.serverIntro')}</p>
        </header>
        <Field label={t('settings:apps.tokenLabel')} hint={t('settings:apps.tokenHint')}>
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
        <Button type="submit" size="lg" disabled={busy || !key.trim()}>
          {busy ? t('settings:apps.connecting') : t('settings:apps.connect')}
        </Button>
        <p className="server-access-note">
          <span>{t('settings:apps.tokenPrivate')}</span>{' '}
          <a
            className="text-link"
            href="https://nod.n8n.io/docs/deploy/self-host/"
            target="_blank"
            rel="noreferrer"
          >
            {t('settings:apps.selfHostGuide')}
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
        <EyeSlashIcon aria-hidden="true" />
      </template>
      <template id="access-error">
        <Notice>{null}</Notice>
      </template>
    </>
  );
}
