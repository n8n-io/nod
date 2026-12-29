import { useState } from 'react';
import { NumberField } from '@base-ui/react/number-field';
import type { Limit } from '../pages/usage';
import { api, errorMessage } from '../lib/api';
import { Button } from '../ui/button';
import { DialogActions, DialogDescription, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';

const limitFormat = { maximumFractionDigits: 2, useGrouping: false };

export function UsageLimitForm({
  limit: { setting, label, description, saved, optional },
  busy,
  onBusy,
  onSaved,
  onClose,
}: {
  limit: Limit;
  busy: boolean;
  onBusy(busy: boolean): void;
  onSaved(): Promise<unknown>;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState('');
  async function save(value: number | null) {
    if (busy) return;
    onBusy(true);
    setError('');
    try {
      await api('/api/trust/limit', { method: 'PUT', body: JSON.stringify({ [setting]: value }) });
      await onSaved();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      onBusy(false);
    }
  }
  function submit() {
    if (draft === null || draft < 1) setError('Enter an amount of at least $1.');
    else void save(draft);
  }
  return (
    <>
      <DialogTitle>{label}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="usage-limit">
          <span aria-hidden="true">$</span>
          <NumberField.Root
            className="usage-limit-field"
            value={draft}
            onValueChange={(next) => {
              setDraft(next);
              setError('');
            }}
            min={1}
            allowOutOfRange
            step={0.01}
            format={limitFormat}
            disabled={busy}
          >
            <NumberField.Input
              className="input"
              inputMode="decimal"
              aria-label={`${label} in US dollars`}
              aria-invalid={error ? true : undefined}
            />
          </NumberField.Root>
        </div>
        {error && <Notice>{error}</Notice>}
        <DialogActions className="usage-limit-actions">
          {optional && saved !== null && (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}>
              Remove limit
            </Button>
          )}
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </form>
    </>
  );
}
