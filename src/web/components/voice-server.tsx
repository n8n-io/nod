import { useState } from 'react';
import { useModels } from '../hooks/use-models';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { useSettingsDraft } from './settings-drafts';

const empty = { url: '', key: '', model: '', voices: '' };

export function VoiceServer({
  onConnected,
  onDisconnected,
  onBusyChange,
  onDirtyChange,
  disabled = false,
}: {
  onConnected(): void;
  onDisconnected(): void;
  onBusyChange(busy: boolean): void;
  onDirtyChange(dirty: boolean): void;
  disabled?: boolean;
}) {
  const models = useModels();
  const [form, setForm] = useState(empty);
  const connection = models.data?.connections.find((item) => item.provider === 'voice-server');
  const dirty = Object.values(form).some((value) => value.trim());
  const locked = disabled || models.busy;
  function edit(next: typeof empty) {
    setForm(next);
    onDirtyChange(Object.values(next).some((value) => value.trim()));
  }
  async function change(path: string, method: string, body?: unknown) {
    onBusyChange(true);
    try {
      return await models.change(path, method, body);
    } finally {
      onBusyChange(false);
    }
  }
  async function save() {
    if (locked || !form.url.trim()) return false;
    const voices = form.voices
      .split(',')
      .map((voice) => voice.trim())
      .filter(Boolean);
    const saved = await change('/api/models/voice-server', 'POST', {
      url: form.url.trim(),
      ...(form.key.trim() ? { key: form.key.trim() } : {}),
      ...(form.model.trim() ? { model: form.model.trim() } : {}),
      ...(voices.length ? { voices } : {}),
    });
    if (saved) {
      edit(empty);
      onConnected();
    }
    return saved;
  }
  useSettingsDraft('voice-connection', {
    changes: dirty
      ? [{ label: 'Voice server', before: 'Not saved', after: 'Connection details entered' }]
      : [],
    busy: models.busy,
    save,
    discard: () => {
      edit(empty);
      models.setError('');
    },
  });
  const field = (name: keyof typeof empty) => ({
    value: form[name],
    autoComplete: 'off',
    spellCheck: false,
    disabled: locked,
    'data-analytics-private': true,
    onChange: (event: { target: { value: string } }) =>
      edit({ ...form, [name]: event.target.value }),
  });
  return (
    <div className="voice-connections">
      {connection && (
        <div className="voice-connection-entry">
          <span className="voice-connection-identity" data-analytics-private>
            <span>{connection.label}</span>
            <small>
              {connection.status === 'connected' ? 'Connected' : 'Reconnect to continue'}
            </small>
          </span>
          <Button
            type="button"
            variant="ghost"
            disabled={locked || dirty}
            onClick={() =>
              void change(`/api/models/connections/${connection.id}`, 'DELETE').then((removed) => {
                if (removed) onDisconnected();
              })
            }
          >
            Disconnect
          </Button>
        </div>
      )}
      <p className="field-hint">
        {connection
          ? 'A new address replaces this server.'
          : 'Use voices from a server that accepts OpenAI speech requests. Nod sends it the text of each spoken reply.'}
      </p>
      <form
        className="voice-connect-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label="Server address">
          <Input
            {...field('url')}
            inputMode="url"
            required
            maxLength={2000}
            placeholder="http://localhost:8880/v1"
            autoFocus
          />
        </Field>
        <Field label="API key (optional)">
          <Input {...field('key')} type="password" maxLength={32000} />
        </Field>
        <Field label="Model (optional)">
          <Input {...field('model')} maxLength={200} placeholder="tts-1" />
        </Field>
        <Field label="Voice names (optional)">
          <Input {...field('voices')} maxLength={10000} />
        </Field>
        <p className="field-hint">
          Separate voice names with commas. Leave this empty if the server lists its voices.
        </p>
        <div className="voice-connect-actions">
          <Button type="submit" disabled={locked || !form.url.trim()}>
            {models.busy ? 'Connecting…' : 'Connect'}
          </Button>
        </div>
      </form>
      {models.error && <Notice>{models.error}</Notice>}
    </div>
  );
}
