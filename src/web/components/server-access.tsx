import { useState, type FormEvent } from 'react';
import { apiResponse, responseError } from '../lib/api';
import { shorten } from '../../shared/text.ts';
import { NodGlyph } from './motion';
import { Button, Field, Input, Notice } from './ui';

export function ServerAccess({ onConnected }: { onConnected(): Promise<boolean> }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiResponse('/api/access', {
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify({ key: key.trim() }),
      });
      if (!response.ok) {
        const { message } = await responseError(response);
        const wait = Math.ceil(Number(response.headers.get('Retry-After')) / 60) || 1;
        setError(
          response.status === 401
            ? 'Check your token or password and try again.'
            : response.status === 429
              ? `Too many failed attempts. Try again in ${wait} minute${wait === 1 ? '' : 's'}.`
              : `Could not connect (HTTP ${response.status}): ${shorten(message, 200)}`,
        );
        return;
      }
      if (!(await onConnected())) throw new Error('The server session could not be opened.');
      setKey('');
    } catch {
      setError('Could not connect. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="server-access-page">
      <form
        className="server-access"
        aria-labelledby="server-access-title"
        onSubmit={(event) => void connect(event)}
      >
        <header className="server-access-header">
          <NodGlyph size={72} mode="still" />
          <h1 id="server-access-title">Connect to Nod</h1>
          <p>
            This server runs your assistant. Every browser and app you connect to it shares the same
            chats, files and connected apps.
          </p>
        </header>
        <Field
          label="Authentication token or password"
          hint="On a self-hosted server, find NOD_AUTH_TOKEN in its .env file, or use NOD_AUTH_PASSWORD if the server sets one. For a local source install, use the access link printed when Nod starts."
        >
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
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
        <p className="server-access-note">
          Keep your token and password private. They give full access to your assistant.{' '}
          <a
            className="ob-link"
            href="https://nod.n8n.io/docs/deploy/self-host/"
            target="_blank"
            rel="noreferrer"
          >
            Read the self-host guide
          </a>
        </p>
      </form>
    </main>
  );
}
