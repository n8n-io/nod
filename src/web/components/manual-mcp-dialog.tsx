import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LinkIcon } from '../ui/icons';
import { api, errorMessage } from '../lib/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Notice,
} from '../ui/ui';
import Select from '../ui/select';
import './app-discovery-dialog.css';

const authOptions = [
  { value: 'oauth', label: 'Sign in through your browser' },
  { value: 'bearer', label: 'Access token' },
  { value: 'x-api-key', label: 'API key' },
] as const;

type ManualMcpAuth = (typeof authOptions)[number]['value'];

export function ManualMcpDialog({
  initialName = '',
  initialEndpoint = '',
  initialAuth = 'oauth',
  onClose,
  onCreated,
  onSavingChange,
  returnFocus,
}: {
  initialName?: string;
  initialEndpoint?: string;
  initialAuth?: ManualMcpAuth;
  onClose(): void;
  onCreated(id: string): void;
  onSavingChange?(saving: boolean, created?: boolean): void;
  returnFocus(): HTMLElement | null;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [auth, setAuth] = useState<ManualMcpAuth>(initialAuth);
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
    onSavingChange?.(true);
    setError('');
    let created = false;
    try {
      const result = await api<{ id: string }>('/api/apps/mcp', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(values)),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      continuing.current = true;
      created = true;
      onCreated(result.id);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setSaving(false);
      onSavingChange?.(false, created);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="app-discovery-dialog"
        aria-busy={saving}
        finalFocus={() => (continuing.current ? false : (returnFocus() ?? false))}
      >
        <div className="app-discovery-heading">
          <span className="app-discovery-logo">
            <LinkIcon size="lg" aria-hidden="true" />
          </span>
          <div>
            <DialogTitle>Connect an MCP server</DialogTitle>
            <DialogDescription>Add a server to use its tools in Nod.</DialogDescription>
          </div>
        </div>
        <form onSubmit={(event) => void submit(event)} autoComplete="off">
          <Field label="Name">
            <Input
              name="name"
              defaultValue={initialName}
              placeholder="My workspace"
              required
              maxLength={80}
              disabled={saving}
            />
          </Field>
          <Field label="Server URL">
            <Input
              name="endpoint"
              defaultValue={initialEndpoint}
              placeholder="https://example.com/mcp"
              required
              maxLength={2048}
              spellCheck={false}
              disabled={saving}
            />
          </Field>
          <Field label="Authentication">
            <Select
              className="input"
              name="auth"
              options={authOptions}
              value={auth}
              onValueChange={setAuth}
              disabled={saving}
            />
          </Field>
          {error && <Notice>{error}</Notice>}
          <Button type="submit" disabled={saving}>
            {saving ? 'Checking server…' : 'Continue'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
