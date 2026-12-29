import { useState, type FormEvent } from 'react';
import { skillChars, skillDescriptionChars } from '../../../shared/memory';
import { Button } from '../../ui/button';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '../../ui/dialog';
import { Field } from '../../ui/field';
import { Input, Textarea } from '../../ui/input';
import { Notice } from '../../ui/notice';
import { errorMessage } from '../../lib/api';

export function AddSkill({
  onClose,
  onAdd,
}: {
  onClose(): void;
  onAdd(body: { title: string; description: string; body: string }): Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onAdd({ title: title.trim(), description: description.trim(), body: body.trim() });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="memory-dialog" aria-describedby={undefined} data-analytics-private>
        <DialogTitle>New skill</DialogTitle>
        <form className="memory-form" onSubmit={submit}>
          <Field label="Name">
            <Input
              value={title}
              maxLength={64}
              placeholder="Supplier statement download"
              required
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <Field label="When to use it">
            <Input
              value={description}
              maxLength={skillDescriptionChars}
              placeholder="Use when I ask for a supplier statement"
              required
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field label="Steps">
            <Textarea
              className="memory-skill-body"
              value={body}
              maxLength={skillChars}
              rows={10}
              required
              onChange={(event) => setBody(event.target.value)}
            />
          </Field>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button
              type="submit"
              disabled={busy || !title.trim() || !description.trim() || !body.trim()}
            >
              Save skill
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
