import { useState } from 'react';
import type { ChannelSetupSummary } from '../../shared/contracts';
import { Button, DialogTitle, DialogDescription, Field, Input, Notice } from '../ui/ui';
import './discord-setup.css';

export function DiscordSetup({
  setup,
  busy,
  error,
  command,
  onSave,
  onPair,
  onDisconnect,
}: {
  setup?: ChannelSetupSummary;
  busy: boolean;
  error: string;
  command: string | null;
  onSave(input: { botToken: string }): Promise<{ ok: boolean }>;
  onPair(): Promise<unknown>;
  onDisconnect(): void;
}) {
  const [token, setToken] = useState('');
  const expired = Boolean(
    setup?.pairingExpiresAt && Date.parse(setup.pairingExpiresAt) <= Date.now(),
  );
  return (
    <div className="discord-setup">
      <DialogTitle className="channel-wizard-title">
        <img src="/logos/discord.svg" alt="" width={24} height={24} />
        Discord
      </DialogTitle>
      <DialogDescription>
        Chat privately with your personal bot. Only your paired account can ask Nod to act.
      </DialogDescription>
      {error && <Notice>{error}</Notice>}
      {!setup?.enabled ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const input = token;
            setToken('');
            await onSave({ botToken: input });
          }}
        >
          <ol>
            <li>
              Create an application in the{' '}
              <a
                href="https://discord.com/developers/applications"
                target="_blank"
                rel="noreferrer"
              >
                Discord Developer Portal
              </a>
              , then open Bot and copy its token.
            </li>
            <li>
              Leave the Interactions Endpoint URL empty. No privileged intents are needed for
              private messages.
            </li>
            <li>
              Install the bot in a private test server using the bot scope. Do not grant
              Administrator. Open its profile there to send a direct message.
            </li>
          </ol>
          <Field label="Bot token">
            <Input
              id="discord-bot-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
              disabled={busy}
              data-analytics-private
            />
          </Field>
          <Button type="submit" disabled={busy || !token.trim()}>
            {busy ? 'Checking bot…' : 'Connect bot'}
          </Button>
        </form>
      ) : (
        <>
          <p data-analytics-private>Bot: {setup.accountName || 'Your Discord bot'}</p>
          {setup.allowedUserId && (
            <p data-analytics-private>Allowed account: {setup.pairedUser || setup.allowedUserId}</p>
          )}
          {command && !expired ? (
            <div className="discord-pairing" data-analytics-private>
              <p>
                Send this as an ordinary message in your bot’s DM. It is not a registered slash
                command. Keep it private: the account sending it becomes the owner. It expires in 15
                minutes.
              </p>
              <Input
                aria-label="Discord pairing command"
                autoFocus
                value={command}
                readOnly
                onFocus={(event) => event.target.select()}
              />
              {setup.accountHandle && (
                <a
                  href={`https://discord.com/users/${setup.accountHandle}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open your bot’s profile
                </a>
              )}
            </div>
          ) : (
            <Button variant="outline" autoFocus disabled={busy} onClick={() => void onPair()}>
              {expired
                ? 'Get a new pairing code'
                : setup.allowedUserId
                  ? 'Link another account'
                  : 'Link your account'}
            </Button>
          )}
          {setup.allowedUserId && !command && (
            <p>
              Your account is linked. Send a message to the bot to continue your Nod conversation.
            </p>
          )}
          <Button variant="ghost" disabled={busy} onClick={onDisconnect}>
            Disconnect Discord
          </Button>
        </>
      )}
    </div>
  );
}
