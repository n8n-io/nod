import { useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  formatClayAvatar,
  parseClayAvatar,
  type ClayAvatarConfig,
  type ClayCharacter,
  type ClayColor,
} from '../../shared/clay-avatar';
import { botNameLimit, nodBuddyAvatar } from '../../shared/bot-profile';
import {
  clayCharacterOptions,
  clayColors,
  clayFinishes,
  setClayFinish,
  useClayFinish,
} from '../lib/clay-avatar';
import { ClayAvatar } from './clay-avatar';
import { NodBuddy } from './bot-avatar';
import { Pencil } from '../ui/icons';
import { Button, Dialog, DialogContent, DialogTitle, Notice } from '../ui/ui';
import './clay-avatar-dialog.css';

function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}

function toClayDraft(avatar: string, fallback: ClayAvatarConfig): ClayAvatarConfig {
  return parseClayAvatar(avatar) ?? fallback;
}

export function ClayAvatarDialog({
  open,
  mode,
  title,
  initialName,
  canEditName = true,
  avatar,
  fallbackAvatar,
  busy = false,
  error = '',
  submitLabel,
  onClearError,
  onSubmit,
  onOpenChange,
  finalFocus,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  title?: string;
  initialName: string;
  canEditName?: boolean;
  avatar: string;
  fallbackAvatar: ClayAvatarConfig;
  busy?: boolean;
  error?: string;
  submitLabel?: string;
  onClearError?(): void;
  onSubmit(next: { name: string; avatar: string }): Promise<void> | void;
  onOpenChange(open: boolean): void;
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
}) {
  const [draft, setDraft] = useState<ClayAvatarConfig>(() => toClayDraft(avatar, fallbackAvatar));
  const [name, setName] = useState(initialName);
  const [mascot, setMascot] = useState(avatar === nodBuddyAvatar);
  const finish = useClayFinish();
  const wasOpen = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && !wasOpen.current) {
      setDraft(toClayDraft(avatar, fallbackAvatar));
      setMascot(avatar === nodBuddyAvatar);
      setName(initialName);
    }
    wasOpen.current = open;
  }, [open, avatar, fallbackAvatar, initialName]);

  useEffect(() => {
    if (!open || mode !== 'create') return;
    const frame = requestAnimationFrame(() => nameInput.current?.select());
    return () => cancelAnimationFrame(frame);
  }, [open, mode, initialName]);

  const shuffle = () => {
    setMascot(false);
    setDraft({
      color: pickRandom(clayColors).id,
      character: pickRandom(clayCharacterOptions).id as ClayCharacter,
    });
  };

  const trimmedName = name.trim();
  const canSubmit = !busy && (!canEditName || trimmedName.length > 0);
  const heading = title ?? (mode === 'create' ? 'Style your Nod' : `Edit ${initialName}`);
  const primaryLabel =
    submitLabel ??
    (busy ? (mode === 'create' ? 'Creating…' : 'Saving…') : mode === 'create' ? 'Create' : 'Save');

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        className="clay-dialog"
        aria-describedby={undefined}
        finalFocus={finalFocus}
        initialFocus={
          mode === 'create'
            ? undefined
            : () => document.querySelector<HTMLElement>('.dialog-content.clay-dialog')
        }
      >
        <form
          className="clay-dialog-form"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmit) return;
            void onSubmit({
              name: canEditName ? trimmedName : initialName,
              avatar: mascot ? nodBuddyAvatar : formatClayAvatar(draft),
            });
          }}
        >
          <div className="clay-dialog-head">
            <DialogTitle>{heading}</DialogTitle>
          </div>

          <div className="clay-dialog-body">
            <div className="clay-dialog-preview">
              {mascot ? (
                <NodBuddy size="xl" />
              ) : (
                <ClayAvatar
                  config={draft}
                  state="idle"
                  size={212}
                  ground
                  arrive
                  pokeable
                  title="Click to poke"
                />
              )}
              {canEditName ? (
                <div className="clay-dialog-name-field">
                  <label className="clay-dialog-name-box">
                    <input
                      ref={nameInput}
                      className="clay-dialog-name-input"
                      type="text"
                      value={name}
                      placeholder="Give it a name"
                      spellCheck={false}
                      maxLength={botNameLimit}
                      disabled={busy}
                      autoFocus={mode === 'create'}
                      aria-label="Name"
                      onChange={(event) => {
                        setName(event.target.value);
                        onClearError?.();
                      }}
                    />
                    <Pencil className="clay-dialog-name-icon" size={16} aria-hidden="true" />
                  </label>
                </div>
              ) : (
                <span className="clay-dialog-name">{initialName}</span>
              )}
              {error && <Notice kind="error">{error}</Notice>}
            </div>

            <div className="clay-dialog-options">
              <div className="clay-dialog-mascot-option">
                <button
                  type="button"
                  className="avatar-mascot-option"
                  aria-pressed={mascot}
                  disabled={busy}
                  onClick={() => setMascot((current) => !current)}
                >
                  <NodBuddy size="sm" />
                  <span>
                    <b>Nod Buddy</b>
                    <small>Animated mascot</small>
                  </span>
                </button>
              </div>

              <fieldset className="clay-group">
                <legend className="sr-only">Color</legend>
                <div className="clay-swatches">
                  {clayColors.map((entry) => (
                    <label key={entry.id} className="clay-swatch" title={entry.label}>
                      <input
                        type="radio"
                        name="clay-color"
                        value={entry.id}
                        checked={!mascot && draft.color === entry.id}
                        onChange={() => {
                          setMascot(false);
                          setDraft((current) => ({ ...current, color: entry.id as ClayColor }));
                        }}
                      />
                      <i style={{ background: entry.base }} />
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="clay-group">
                <legend className="sr-only">Character</legend>
                <div className="clay-tiles">
                  {clayCharacterOptions.map((item) => (
                    <label key={item.id} className="clay-tile" title={item.label}>
                      <input
                        type="radio"
                        name="clay-character"
                        value={item.id}
                        checked={!mascot && draft.character === item.id}
                        onChange={() => {
                          setMascot(false);
                          setDraft((current) => ({
                            ...current,
                            character: item.id as ClayCharacter,
                          }));
                        }}
                      />
                      <span className="clay-tile-canvas">
                        <ClayAvatar
                          config={{ ...draft, character: item.id as ClayCharacter }}
                          animated={false}
                          size={50}
                        />
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="clay-group">
                <legend className="clay-group-label">Style</legend>
                <div
                  className="clay-segmented"
                  role="radiogroup"
                  aria-label="Style"
                  aria-describedby="clay-style-hint"
                >
                  {clayFinishes.map((entry) => (
                    <label key={entry.id} className="clay-segment">
                      <input
                        type="radio"
                        name="clay-finish"
                        value={entry.id}
                        checked={finish === entry.id}
                        onChange={() => setClayFinish(entry.id)}
                      />
                      <span>{entry.label}</span>
                    </label>
                  ))}
                </div>
                <span id="clay-style-hint" className="clay-group-hint">
                  Applies to every Nod on this computer.
                </span>
              </fieldset>
            </div>
          </div>

          <div className="clay-dialog-foot">
            <Button type="button" variant="ghost" disabled={busy} onClick={shuffle}>
              Shuffle
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {primaryLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
