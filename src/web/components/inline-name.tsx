import { Tooltip } from '../ui/tooltip';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { errorMessage } from '../lib/api';
import './inline-name.css';

export function InlineName({
  value,
  label,
  save,
}: {
  value: string;
  label: string;
  save(value: string): Promise<void>;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function close() {
    flushSync(() => {
      setBusy(false);
      setEditing(false);
    });
    trigger.current?.focus({ preventScroll: true });
  }
  function fail(cause: unknown) {
    flushSync(() => {
      setBusy(false);
      setError(errorMessage(cause));
    });
    field.current?.focus({ preventScroll: true });
  }
  if (!editing)
    return (
      <Tooltip content={`Edit ${label}`}>
        <button
          ref={trigger}
          type="button"
          className="inline-name"
          aria-label={`Edit ${label}: ${value}`}
          onClick={() => {
            setDraft(value);
            setError('');
            setEditing(true);
          }}
        >
          {value}
        </button>
      </Tooltip>
    );
  return (
    <form
      className="inline-name-form"
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !draft.trim()) return;
        setBusy(true);
        void save(draft.trim()).then(close, fail);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          close();
        }
      }}
    >
      <Input
        ref={field}
        autoFocus
        value={draft}
        maxLength={160}
        aria-label={label}
        disabled={busy}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button type="submit" disabled={busy || !draft.trim()}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={close}>
        Cancel
      </Button>
      {error && <Notice>{error}</Notice>}
    </form>
  );
}
