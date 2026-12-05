import { useState, type FormEvent } from 'react';
import { ChevronDown, Flag } from '../components/icons';
import {
  goalCheckInLabels,
  goalKindLabels,
  goalPriorities,
  goalPriorityLabels,
  goalStateLabels,
  type Goal,
  type GoalPriority,
} from '../../shared/goals';
import { PageTitle } from '../components/page-title';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Loading,
  Notice,
} from '../components/ui';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage, post } from '../lib/api';
import { formatDateTime, useDateFormat } from '../lib/date-format';

const goalsPath = '/api/goals';

function patch(id: string, body: Record<string, unknown>) {
  return api<Goal>(`${goalsPath}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function progress(goal: Goal) {
  const total = goal.milestones.length;
  const done = goal.milestones.filter((milestone) => milestone.done).length;
  return total ? { done, total } : null;
}

function GoalCard({ goal, onChanged }: { goal: Goal; onChanged(): void }) {
  useDateFormat();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const counts = progress(goal);
  const closed = goal.state === 'done' || goal.state === 'dropped';
  async function run(change: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await change();
      onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="saved-plan goal-card" data-priority={goal.priority} data-state={goal.state}>
      <div className="saved-plan-title">
        <h2>{goal.title}</h2>
        <span className="saved-plan-status">{goalStateLabels[goal.state]}</span>
      </div>
      <div className="saved-plan-meta">
        <span>{goalPriorityLabels[goal.priority]}</span>
        <span>{goalKindLabels[goal.kind]}</span>
        {goal.checkIn !== 'none' && <span>{goalCheckInLabels[goal.checkIn]}</span>}
        {goal.deadline && <span>Due {goal.deadline}</span>}
        {counts && (
          <span>
            {counts.done}/{counts.total} milestones
          </span>
        )}
      </div>
      {counts && (
        <div
          className="goal-progress"
          role="progressbar"
          aria-label="Milestones done"
          aria-valuemin={0}
          aria-valuemax={counts.total}
          aria-valuenow={counts.done}
        >
          <span style={{ width: `${Math.round((counts.done / counts.total) * 100)}%` }} />
        </div>
      )}
      <p className="goal-done-when">
        <strong>Done when</strong> {goal.doneWhen}
      </p>
      {goal.evidence && (
        <p className="goal-done-when">
          <strong>Evidence</strong> {goal.evidence}
        </p>
      )}
      <details className="goal-details">
        <summary>
          Details and activity <ChevronDown size={16} aria-hidden="true" />
        </summary>
        {goal.details && <p className="goal-text">{goal.details}</p>}
        {goal.milestones.length > 0 && (
          <ul className="goal-milestones" role="list">
            {goal.milestones.map((milestone) => (
              <li key={milestone.id}>
                <label>
                  <Checkbox
                    checked={milestone.done}
                    disabled={busy || closed}
                    onChange={(event) =>
                      void run(() =>
                        patch(goal.id, {
                          [event.target.checked ? 'completeMilestones' : 'reopenMilestones']: [
                            milestone.id,
                          ],
                        }),
                      )
                    }
                  />
                  <span data-done={milestone.done}>{milestone.title}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <ol className="goal-log" role="list">
          {[...goal.log].reverse().map((entry, index) => (
            <li key={`${entry.at}-${index}`}>
              <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>
              <span>{entry.by === 'nod' ? 'Nod' : 'You'}</span> {entry.text}
            </li>
          ))}
        </ol>
      </details>
      {error && <Notice>{error}</Notice>}
      <div className="goal-actions">
        {goal.state === 'proposed' && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void run(() => patch(goal.id, { state: 'active' }))}
          >
            Approve
          </Button>
        )}
        {!closed && (
          <select
            className="input goal-priority"
            aria-label="Priority"
            value={goal.priority}
            disabled={busy}
            onChange={(event) =>
              void run(() => patch(goal.id, { priority: Number(event.target.value) }))
            }
          >
            {goalPriorities.map((value) => (
              <option key={value} value={value}>
                {goalPriorityLabels[value]}
              </option>
            ))}
          </select>
        )}
        {goal.state === 'active' && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => patch(goal.id, { state: 'paused' }))}
          >
            Pause
          </Button>
        )}
        {goal.state === 'paused' && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => patch(goal.id, { state: 'active' }))}
          >
            Resume
          </Button>
        )}
        {!closed && goal.state !== 'proposed' && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => post(`${goalsPath}/${goal.id}/complete`, {}))}
          >
            Mark done
          </Button>
        )}
        {!closed && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => patch(goal.id, { state: 'dropped' }))}
          >
            {goal.state === 'proposed' ? 'Dismiss' : 'Drop'}
          </Button>
        )}
        {closed && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => post(`${goalsPath}/${goal.id}/reopen`, {}))}
          >
            Reopen
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="goal-delete"
          disabled={busy}
          onBlur={() => setConfirmDelete(false)}
          onClick={() =>
            confirmDelete
              ? void run(() => api(`${goalsPath}/${goal.id}`, { method: 'DELETE' }))
              : setConfirmDelete(true)
          }
        >
          {confirmDelete ? 'Confirm delete' : 'Delete'}
        </Button>
      </div>
    </article>
  );
}

function NewGoal({ onClose, onCreated }: { onClose(): void; onCreated(): void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [kind, setKind] = useState<Goal['kind']>('one_time');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (name: string) => String(values.get(name) ?? '').trim();
    setSaving(true);
    setError('');
    try {
      await post(goalsPath, {
        title: text('title'),
        doneWhen: text('doneWhen'),
        kind,
        priority: Number(values.get('priority')),
        checkIn: text('checkIn'),
        deadline: text('deadline') || null,
        details: text('details'),
        milestones: text('milestones')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      });
      onCreated();
    } catch (cause) {
      setError(errorMessage(cause));
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="goal-dialog" aria-busy={saving}>
        <DialogTitle>New goal</DialogTitle>
        <DialogDescription>
          Nod sees your active goals and works on them by priority.
        </DialogDescription>
        <form onSubmit={(event) => void submit(event)} autoComplete="off">
          <Field label="Goal">
            <Input
              name="title"
              required
              maxLength={200}
              disabled={saving}
              placeholder="Grow Instagram to 5,000 followers"
            />
          </Field>
          <Field label="Done when" hint="A condition Nod can check.">
            <Input
              name="doneWhen"
              required
              maxLength={1000}
              disabled={saving}
              placeholder="The account shows 5,000 followers"
            />
          </Field>
          <div className="goal-dialog-row">
            <Field label="Kind">
              <select
                className="input"
                name="kind"
                value={kind}
                disabled={saving}
                onChange={(event) => setKind(event.target.value as Goal['kind'])}
              >
                {Object.entries(goalKindLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className="input" name="priority" defaultValue={2} disabled={saving}>
                {goalPriorities.map((value: GoalPriority) => (
                  <option key={value} value={value}>
                    {goalPriorityLabels[value]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Check-in">
              <select
                key={kind}
                className="input"
                name="checkIn"
                defaultValue={kind === 'one_time' ? 'none' : 'daily'}
                disabled={saving}
              >
                {Object.entries(goalCheckInLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Deadline">
              <Input name="deadline" type="date" disabled={saving} />
            </Field>
          </div>
          <Field label="Details">
            <textarea
              className="input"
              name="details"
              rows={3}
              maxLength={4000}
              disabled={saving}
            />
          </Field>
          <Field label="Milestones" hint="One per line.">
            <textarea className="input" name="milestones" rows={3} disabled={saving} />
          </Field>
          {error && <Notice>{error}</Notice>}
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Create goal'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Goals({ onAsk }: { onAsk(text: string): void }) {
  const goals = usePageData<Goal[]>(goalsPath);
  const [creating, setCreating] = useState(false);
  const all = goals.data ?? [];
  const proposed = all.filter((goal) => goal.state === 'proposed');
  const open = all.filter((goal) => goal.state === 'active' || goal.state === 'paused');
  const finished = all.filter((goal) => goal.state === 'done' || goal.state === 'dropped');
  const refresh = () => void goals.refresh();
  return (
    <div className="content-page secondary-page goals-page">
      <header className="page-heading secondary-heading">
        <PageTitle path="/goals" />
        <div className="secondary-heading-actions">
          <Button variant="ghost" size="sm" onClick={() => onAsk('Help me set a goal')}>
            Ask Nod
          </Button>
          <Button size="sm" onClick={() => setCreating(true)}>
            New goal
          </Button>
        </div>
      </header>
      {goals.error && <Notice>{goals.error}</Notice>}
      {!goals.data && !goals.error && <Loading label="Loading goals…" />}
      {goals.data && !all.length && (
        <div className="goal-empty">
          <Flag size={24} aria-hidden="true" />
          <p>
            Set what you want to achieve. Nod works on active goals by priority and checks each one
            is really done before it says so.
          </p>
        </div>
      )}
      {proposed.length > 0 && (
        <section className="goal-section" aria-label="Proposed goals">
          <h2 className="goal-section-title">Proposed by Nod</h2>
          <div className="saved-plan-list">
            {proposed.map((goal) => (
              <GoalCard key={goal.id} goal={goal} onChanged={refresh} />
            ))}
          </div>
        </section>
      )}
      {open.length > 0 && (
        <section className="goal-section" aria-label="Goals">
          <div className="saved-plan-list">
            {open.map((goal) => (
              <GoalCard key={goal.id} goal={goal} onChanged={refresh} />
            ))}
          </div>
        </section>
      )}
      {finished.length > 0 && (
        <details className="schedule-inactive">
          <summary>
            Finished <span>{finished.length}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="saved-plan-list">
            {finished.map((goal) => (
              <GoalCard key={goal.id} goal={goal} onChanged={refresh} />
            ))}
          </div>
        </details>
      )}
      {creating && (
        <NewGoal
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}
