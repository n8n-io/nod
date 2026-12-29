import { useState, type FormEvent } from 'react';
import { areaLabels, memoryAreas, noteChars, type MemoryArea } from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '../../ui/dialog';
import { Field } from '../../ui/field';
import { Input, Textarea } from '../../ui/input';
import { Notice } from '../../ui/notice';
import Select from '../../ui/select';
import { errorMessage } from '../../lib/api';
import { dayKey, useDateFormat } from '../../lib/date-format';

export function AddNote({
  onClose,
  onAdd,
  returnFocus,
}: {
  onClose(): void;
  returnFocus: React.RefObject<HTMLButtonElement | null>;
  onAdd(body: { area: MemoryArea; text: string; expires?: string }): Promise<void>;
}) {
  const format = useDateFormat();
  const [area, setArea] = useState<MemoryArea>('about');
  const [text, setText] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onAdd({ area, text: text.trim(), ...(expires ? { expires } : {}) });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="memory-dialog"
        data-analytics-private
        finalFocus={() => (returnFocus.current?.isConnected ? returnFocus.current : false)}
      >
        <DialogTitle>Add a note</DialogTitle>
        <form className="memory-form" onSubmit={submit}>
          <Field label="Note">
            <Textarea
              value={text}
              maxLength={noteChars}
              rows={3}
              placeholder="I prefer an aisle seat"
              autoFocus
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <Field label="Category">
            <Select
              className="memory-short-input"
              options={memoryAreas.map((value) => ({ value, label: areaLabels[value] }))}
              value={area}
              onValueChange={setArea}
            />
          </Field>
          <Field label="Keep until" hint="Optional. After this date, the note moves to Archived.">
            <Input
              className="memory-short-input"
              type="date"
              value={expires}
              min={dayKey(Date.now(), format)}
              onChange={(event) => setExpires(event.target.value)}
            />
          </Field>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !text.trim()}>
              {busy ? 'Adding…' : 'Add note'}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
