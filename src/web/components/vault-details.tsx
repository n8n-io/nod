import { useEffect, useId, useRef, useState } from 'react';
import { CopyIcon, EyeIcon, EyeSlashIcon } from '../ui/icons';
import type {
  VaultEntry,
  VaultEntryDetails,
  VaultEntryPassword,
  VaultCardNumber,
  VaultListEntry,
} from '../../shared/contracts';
import { api, ApiError } from '../lib/api';
import { originLabel, suggestLoginName } from '../lib/vault-name';
import {
  clearVaultSecret,
  formatCardExpiry,
  parseCardExpiry,
  VaultFields,
  type VaultSecretName,
} from './vault-item-form';
import { useSettingsDraft } from './settings-drafts';
import { VaultBackButton, VaultEntryIcon, VaultSurface, VaultTitle } from './vault-surface';
import { Button } from '../ui/button';
import {
  AlertDialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../ui/dialog';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import './vault-details.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

function hasChanges(form: HTMLFormElement, details: VaultEntryDetails) {
  const data = new FormData(form);
  if (String(data.get('label') ?? '') !== details.label) return true;
  if (
    String(data.get('cardNumber') ?? '').trim() ||
    Boolean(data.get('password')) ||
    String(data.get('authenticatorKey') ?? '').trim() ||
    data.get('removeAuthenticator')
  )
    return true;
  if (details.kind === 'login') return String(data.get('username') ?? '') !== details.username;
  const expiry = parseCardExpiry(data.get('expiry'));
  return (
    String(data.get('cardholder') ?? '') !== details.cardholder ||
    expiry?.expiryMonth !== details.expiryMonth ||
    expiry?.expiryYear !== details.expiryYear
  );
}

export function VaultDetails({
  entry,
  autoFocus,
  backLabel,
  onClose,
  onSaved,
  onDeleted,
  visible = true,
  children,
}: {
  entry: VaultEntry;
  visible?: boolean;
  autoFocus?: boolean;
  backLabel: string;
  onClose(): boolean | void;
  onSaved(entry: VaultListEntry): void;
  onDeleted(id: string): void;
  children?: React.ReactNode | ((details: VaultEntryDetails) => React.ReactNode);
}) {
  const { t } = useTranslation('common');

  const [details, setDetails] = useState<VaultEntryDetails | null>(null);
  const [detailsError, setDetailsError] = useState(false);
  const [secrets, setSecrets] = useState<Partial<Record<VaultSecretName, string>>>({});
  const [busy, setBusy] = useState<{
    action: 'identity' | 'show' | 'copy';
    name?: VaultSecretName;
  } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [formRevision, setFormRevision] = useState(0);
  const formId = useId();
  const bar = useRef<HTMLDivElement>(null);
  const editForm = useRef<HTMLFormElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const previousDeleting = useRef(deleting);
  const active = useRef(false);
  const detailsRequest = useRef<AbortController | null>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const saveRequest = useRef<AbortController | null>(null);
  const actionGeneration = useRef(0);
  const isCard = entry.kind === 'card';
  const unreadable = 'unreadable' in entry && entry.unreadable === true;
  const identityName =
    details?.kind === 'login'
      ? (details.identifierLabel ?? t('vault:usernameOrEmail'))
      : isCard
        ? t('vault:cardholder')
        : t('vault:usernameOrEmail');

  function cancelAction() {
    actionGeneration.current += 1;
    actionRequest.current?.abort();
    actionRequest.current = null;
  }

  function hideRevealed() {
    cancelAction();
    setSecrets({});
    setBusy(null);
    setError('');
    setNotice('');
  }

  function hideSecrets() {
    hideRevealed();
    clearVaultSecret(editForm.current);
    updateDirty();
  }

  function updateDirty() {
    if (details && editForm.current && !saving) setDirty(hasChanges(editForm.current, details));
  }

  const hideSecretsRef = useRef(hideSecrets);
  hideSecretsRef.current = hideSecrets;

  useEffect(() => {
    if (!visible) hideRevealed();
  }, [visible]);

  async function loadDetails() {
    detailsRequest.current?.abort();
    const request = new AbortController();
    detailsRequest.current = request;
    setDetailsError(false);
    try {
      const value = await api<VaultEntryDetails>(
        `/api/vault/${encodeURIComponent(entry.id)}/details`,
        { method: 'POST', body: '{}', cache: 'no-store', signal: request.signal },
      );
      if (!active.current || request.signal.aborted || detailsRequest.current !== request) return;
      if (value.id !== entry.id || value.kind !== entry.kind)
        throw new Error(i18n.t('common:vaultEntry.unexpected'));
      setDetails(value);
    } catch {
      if (active.current && !request.signal.aborted && detailsRequest.current === request)
        setDetailsError(true);
    }
  }

  useEffect(() => {
    active.current = true;
    if (unreadable) setDetailsError(true);
    else void loadDetails();
    const clear = () => hideSecretsRef.current();
    const hidden = () => {
      if (document.hidden) clear();
    };
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      active.current = false;
      detailsRequest.current?.abort();
      saveRequest.current?.abort();
      cancelAction();
      clearVaultSecret(editForm.current);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [entry.id]);

  useEffect(() => {
    if (previousDeleting.current === deleting) return;
    previousDeleting.current = deleting;
    if (deleting) footer.current?.querySelector<HTMLButtonElement>('button')?.focus();
    else deleteTrigger.current?.focus();
  }, [deleting]);

  useEffect(() => {
    if (editing) editForm.current?.querySelector<HTMLInputElement>('input[name="label"]')?.focus();
  }, [editing]);

  useEffect(() => {
    if (formRevision) bar.current?.querySelector<HTMLButtonElement>('[data-vault-edit]')?.focus();
  }, [formRevision]);

  function discardChanges() {
    hideSecrets();
    setFormRevision((value) => value + 1);
    setDirty(false);
    setEditing(false);
  }

  useSettingsDraft(`vault-edit-${entry.id}`, {
    changes:
      editing && dirty && details
        ? [{ label: t('vault:vault'), before: details.label, after: t('vault:unsavedEdits') }]
        : [],
    busy: saving,
    inline: true,
    save: persist,
    discard: discardChanges,
  });

  async function saveChanges(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await persist();
  }

  async function persist() {
    const form = editForm.current;
    if (!details || saving || deleting || !active.current || !form) return false;
    if (!hasChanges(form, details)) {
      discardChanges();
      return true;
    }
    if (!form.reportValidity()) return false;
    const data = new FormData(form);
    const expiry = isCard ? parseCardExpiry(data.get('expiry')) : null;
    if (isCard && !expiry) {
      setError(i18n.t('vault:expiryHint'));
      editForm.current?.querySelector<HTMLInputElement>('input[name="expiry"]')?.focus();
      return false;
    }
    const username = String(data.get('username') ?? '');
    const cardholder = String(data.get('cardholder') ?? '');
    let replacement = String(data.get(isCard ? 'cardNumber' : 'password') ?? '');
    if (isCard && !replacement.trim()) replacement = '';
    const hasPassword =
      details.kind === 'login' && (Boolean(replacement) || details.hasPassword !== false);
    let authenticatorKey = data.get('removeAuthenticator')
      ? ''
      : String(data.get('authenticatorKey') ?? '').trim() || undefined;
    const hasAuthenticator =
      details.kind === 'login' &&
      (authenticatorKey === undefined ? details.hasAuthenticator : Boolean(authenticatorKey));
    let body = JSON.stringify(
      isCard
        ? {
            kind: 'card',
            label: String(data.get('label') ?? ''),
            cardholder,
            ...expiry,
            ...(replacement ? { cardNumber: replacement } : {}),
          }
        : {
            label:
              String(data.get('label') ?? '').trim() ||
              suggestLoginName(entry.kind === 'login' ? entry.origin : ''),
            username,
            ...(replacement ? { password: replacement } : {}),
            ...(authenticatorKey === undefined ? {} : { authenticatorKey }),
          },
    );
    replacement = '';
    authenticatorKey = undefined;
    data.delete('password');
    data.delete('cardNumber');
    data.delete('authenticatorKey');
    hideSecrets();
    const request = new AbortController();
    saveRequest.current = request;
    const current = () =>
      active.current && !request.signal.aborted && saveRequest.current === request;
    setSaving(true);
    try {
      const pending = api<VaultEntry>(`/api/vault/${encodeURIComponent(entry.id)}`, {
        method: 'PATCH',
        body,
        cache: 'no-store',
        signal: request.signal,
      });
      body = '';
      const updated = await pending;
      if (!current()) return false;
      if (
        updated.id !== entry.id ||
        updated.kind !== details.kind ||
        (updated.kind === 'login' && details.kind === 'login' && updated.origin !== details.origin)
      )
        throw new Error(i18n.t('common:vaultEntry.unexpected'));
      setDetails(
        updated.kind === 'card'
          ? { ...updated, cardholder }
          : { ...updated, username, hasPassword, hasAuthenticator },
      );
      setFormRevision((value) => value + 1);
      setDirty(false);
      setEditing(false);
      setNotice(isCard ? i18n.t('vault:updatedCard') : i18n.t('vault:updatedLogin'));
      onSaved(updated.kind === 'card' ? updated : { ...updated, username });
      return true;
    } catch (error) {
      if (current())
        setError(
          error instanceof ApiError
            ? error.message
            : isCard
              ? i18n.t('vault:updateCardError')
              : i18n.t('vault:updateLoginError'),
        );
      return false;
    } finally {
      body = '';
      if (current()) {
        saveRequest.current = null;
        setSaving(false);
      }
    }
  }

  async function remove() {
    if (saving || !active.current || !deleting) return;
    const request = new AbortController();
    saveRequest.current = request;
    const current = () =>
      active.current && !request.signal.aborted && saveRequest.current === request;
    setSaving(true);
    setError('');
    try {
      await api(`/api/vault/${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
        cache: 'no-store',
        signal: request.signal,
      });
      if (!current()) return;
      active.current = false;
      detailsRequest.current?.abort();
      hideSecrets();
      setDetails(null);
      onDeleted(entry.id);
    } catch {
      if (current()) setError(isCard ? t('vault:deleteCardError') : t('vault:deleteLoginError'));
    } finally {
      if (current()) {
        saveRequest.current = null;
        setSaving(false);
      }
    }
  }

  async function performAction(action: 'identity' | 'show' | 'copy', name?: VaultSecretName) {
    if (!details || busy || saving || deleting || !active.current || document.hidden) return;
    cancelAction();
    const generation = actionGeneration.current;
    const request = new AbortController();
    actionRequest.current = request;
    const current = () =>
      active.current &&
      generation === actionGeneration.current &&
      !request.signal.aborted &&
      !document.hidden;
    const secretLabel = name === 'cardNumber' ? t('vault:cardNumber') : t('vault:password');
    setBusy({ action, name });
    setError('');
    setNotice('');
    let value = '';
    try {
      if (action === 'identity')
        value = details.kind === 'card' ? details.cardholder : details.username;
      else if (name && secrets[name] !== undefined) value = secrets[name]!;
      else if (name) {
        const result = await api<VaultEntryPassword | VaultCardNumber>(
          `/api/vault/${encodeURIComponent(entry.id)}/${name === 'cardNumber' ? 'card-number' : 'password'}`,
          { method: 'POST', body: '{}', cache: 'no-store', signal: request.signal },
        );
        if (!current()) return;
        value = 'password' in result ? result.password : result.cardNumber;
      }
      if (!current()) return;
      if (action === 'show' && name) {
        const revealed = value;
        setSecrets((previous) => ({ ...previous, [name]: revealed }));
      } else {
        const copying = navigator.clipboard.writeText(value);
        value = '';
        await copying;
        if (current())
          setNotice(
            t('vault:copiedName', { name: action === 'identity' ? identityName : secretLabel }),
          );
      }
    } catch {
      if (current()) {
        setSecrets({});
        setError(
          action === 'show'
            ? name === 'cardNumber'
              ? t('vault:showCardNumberError')
              : t('vault:showPasswordError')
            : t('vault:copyError'),
        );
      }
    } finally {
      value = '';
      if (current()) {
        actionRequest.current = null;
        setBusy(null);
      }
    }
  }

  function secretControls(name: VaultSecretName, label: string, mask: string) {
    const value = secrets[name];
    return (
      <>
        {value === undefined ? (
          <span
            className="vault-password-mask"
            aria-label={t('vault:secretHidden', { name: label })}
          >
            {mask}
          </span>
        ) : (
          <span className="vault-detail-value vault-password-visible">{value}</span>
        )}
        <div className="vault-detail-actions">
          <Button
            type="button"
            variant="ghost"
            square
            aria-label={t(value === undefined ? 'vault:showName' : 'vault:hideName', {
              name: label,
            })}
            aria-pressed={value !== undefined}
            disabled={saving || (value === undefined && busy !== null)}
            onClick={() =>
              value === undefined ? void performAction('show', name) : hideRevealed()
            }
          >
            {value === undefined ? <EyeIcon /> : <EyeSlashIcon />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            square
            aria-label={t('vault:copyName', { name: label })}
            disabled={saving || busy !== null}
            onClick={() => void performAction('copy', name)}
          >
            <CopyIcon aria-hidden="true" />
          </Button>
        </div>
      </>
    );
  }

  function close() {
    if (saving) return;
    if (editing) {
      discardChanges();
      return;
    }
    hideSecrets();
    return onClose();
  }

  function startEditing() {
    hideRevealed();
    setEditing(true);
  }

  const host = entry.kind === 'login' ? originLabel(entry.origin) : '';
  const name = details?.label ?? entry.label;
  const removal = host ? t('vault:removalHost', { name, host }) : t('vault:removal', { name });
  const copyButton = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="ghost"
      square
      aria-label={t('vault:copyName', { name: label })}
      disabled={saving || busy !== null}
      onClick={onClick}
    >
      <CopyIcon aria-hidden="true" />
    </Button>
  );
  const field = (label: string, value: React.ReactNode, actions?: React.ReactNode) => (
    <div className="vault-inset-row">
      <span className="vault-inset-label">{label}</span>
      <div className="vault-inset-value">
        {value}
        {actions && <div className="vault-detail-actions">{actions}</div>}
      </div>
    </div>
  );

  return (
    <VaultSurface label={name} autoFocus={autoFocus} onClose={close}>
      <div className="vault-bar" ref={bar}>
        <VaultBackButton label={backLabel} onClick={close} />
        <div className="vault-bar-actions">
          {editing ? (
            <>
              <Button type="button" variant="ghost" disabled={saving} onClick={discardChanges}>
                {t('vault:cancel')}
              </Button>
              <Button type="submit" form={formId} disabled={saving || !dirty}>
                {saving ? t('common:saving') : t('common:save')}
              </Button>
            </>
          ) : (
            <>
              {(details || detailsError) && (
                <Button
                  ref={deleteTrigger}
                  type="button"
                  variant="secondary"
                  className="vault-delete"
                  disabled={saving}
                  onClick={() => {
                    hideSecrets();
                    setDeleting(true);
                  }}
                >
                  {t('vault:delete')}
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                data-vault-edit
                disabled={!details || saving}
                onClick={startEditing}
              >
                {t('vault:edit')}
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="vault-hero">
        <span className="vault-hero-icon" aria-hidden="true">
          <VaultEntryIcon entry={entry} size="xl" />
        </span>
        <VaultTitle>{name}</VaultTitle>
        <p>
          {entry.kind === 'card' ? (
            `${entry.brand} •••• ${entry.last4}`
          ) : (
            <a href={entry.origin} target="_blank" rel="noopener noreferrer">
              {host}
            </a>
          )}
        </p>
      </div>
      {!details ? (
        detailsError ? (
          <div className="vault-inset-note">
            <Notice>
              {unreadable
                ? t('vault:unreadable')
                : isCard
                  ? t('vault:openCardError')
                  : t('vault:openLoginError')}
            </Notice>
            {!unreadable && (
              <Button variant="secondary" onClick={() => void loadDetails()}>
                {t('vault:tryAgain')}
              </Button>
            )}
          </div>
        ) : (
          <Loading label={isCard ? t('vault:openCardLabel') : t('vault:openLoginLabel')} />
        )
      ) : editing ? (
        <form
          id={formId}
          key={formRevision}
          ref={editForm}
          onSubmit={(event) => void saveChanges(event)}
          onInput={updateDirty}
          className="vault-inset vault-edit-form"
          autoComplete="off"
        >
          <VaultFields kind={entry.kind} details={details} disabled={saving} />
        </form>
      ) : (
        <div className="vault-inset">
          {field(
            identityName,
            <span className="vault-detail-value">
              {details.kind === 'card' ? details.cardholder : details.username || '—'}
            </span>,
            copyButton(identityName, () => void performAction('identity')),
          )}
          {details.kind === 'card' ? (
            <>
              {field(
                t('vault:cardNumber'),
                secretControls('cardNumber', t('vault:cardNumber'), `•••• ${details.last4}`),
              )}
              {field(
                t('vault:expiryDate'),
                <span className="vault-detail-value">
                  {formatCardExpiry(details.expiryMonth, details.expiryYear)}
                </span>,
              )}
            </>
          ) : (
            <>
              {field(
                t('vault:password'),
                details.hasPassword === false ? (
                  <span className="vault-secret-empty">{t('vault:notSaved')}</span>
                ) : (
                  secretControls('password', t('vault:password'), '••••••••')
                ),
              )}
              {field(
                t('vault:authenticator'),
                details.hasAuthenticator ? (
                  <span className="vault-detail-value">{t('vault:saved')}</span>
                ) : (
                  <span className="vault-secret-empty">{t('vault:notSaved')}</span>
                ),
              )}
            </>
          )}
        </div>
      )}
      {error && !deleting && <Notice>{error}</Notice>}
      <p className={notice ? 'vault-detail-status' : 'sr-only'} role="status" aria-live="polite">
        {notice}
      </p>
      {details && !editing && (typeof children === 'function' ? children(details) : children)}
      <AlertDialog
        open={deleting}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setError('');
            setDeleting(false);
          }
        }}
      >
        <DialogContent
          className="vault-confirm"
          initialFocus={() => footer.current?.querySelector<HTMLButtonElement>('button') ?? true}
          finalFocus={false}
        >
          <DialogTitle>
            {isCard ? t('vault:deleteThisCard') : t('vault:deleteThisLogin')}
          </DialogTitle>
          <DialogDescription>{removal}</DialogDescription>
          {error && <Notice>{error}</Notice>}
          <DialogActions ref={footer}>
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => {
                setError('');
                setDeleting(false);
              }}
            >
              {t('vault:cancel')}
            </Button>
            <Button variant="destructive" disabled={saving} onClick={() => void remove()}>
              {saving
                ? t('vault:deleteBusy')
                : isCard
                  ? t('vault:deleteCard')
                  : t('vault:deleteLogin')}
            </Button>
          </DialogActions>
        </DialogContent>
      </AlertDialog>
    </VaultSurface>
  );
}
