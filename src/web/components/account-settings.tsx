import { focusMessage } from '../lib/bots';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { clsx as cn } from 'clsx';
import { ArrowUpRightIcon } from '../ui/common-icons';
import type { AccountControls, AccountTab } from './account-menu';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';
import type { MemoryNavigationState } from '../pages/memory';
import { OnDemand, isLoaded } from './on-demand';
import {
  SettingsDraftContext,
  useSettingsDrafts,
  type RegisteredSettingsDraft,
} from './settings-drafts';
import { useDesktopSettings } from './desktop-settings';
import { clientPlatform, desktopSettingsAvailable } from '../lib/desktop';
import { guardNavigation, navigate } from '../lib/navigation';
import { SettingsNav } from './settings-nav';
import { captureAnalytics, type AnalyticsProperties } from '../lib/analytics';
import { errorMessage } from '../lib/api';

import { isSettingsPage, settingsSections } from '../lib/settings-sections';
import './account-region.css';
import './account-settings.css';
import '../pages/usage.css';

type SectionId = (typeof settingsSections)[number]['id'];

const loadGeneral = () => import('./settings-preferences');
const loadNotifications = () => import('./notification-settings');
const loadModels = async () => {
  const [settings, picker] = await Promise.all([import('./models'), import('./model-picker')]);
  return { ...settings, ...picker };
};
const loadVoice = () => import('./voice-settings');
const loadMemory = () => import('../pages/memory');
const loadComputer = () => import('./computer-use-settings');
const loadPrivacy = () => import('./privacy-settings');
const loadUsage = () => import('../pages/usage');
const loadVault = () => import('../pages/vault');
const ownHeading = new Set<SectionId>(['memory', 'computer', 'usage', 'vault']);

function SettingsSections({
  id,
  section,
  panel,
}: {
  id: string;
  section: SectionId;
  panel(item: SectionId): ReactNode;
}) {
  const [visited, setVisited] = useState([section]);
  if (!visited.includes(section)) setVisited([...visited, section]);
  return settingsSections.map((item) => (
    <section
      key={item.id}
      className={cn(
        'settings-category',
        (item.id === 'memory' || item.id === 'skills') && 'settings-memory',
        item.id === 'privacy' && 'settings-privacy',
        (item.id === 'usage' || item.id === 'vault') && 'settings-page',
      )}
      aria-labelledby={`${id}-${item.id}`}
      hidden={section !== item.id}
    >
      {!ownHeading.has(item.id) && (
        <h2 id={`${id}-${item.id}`} tabIndex={-1}>
          {item.label}
        </h2>
      )}
      {visited.includes(item.id) && panel(item.id)}
    </section>
  ));
}

export function AccountSettings({
  account,
  open,
  initialTab,
  openRequest,
  onOpenChange,
  onSection,
  onReplayOnboarding,
  onOpenSource,
}: {
  account: AccountControls;
  open: boolean;
  initialTab: AccountTab;
  openRequest: number;
  onOpenChange(open: boolean): void;
  onSection(tab: AccountTab, trigger?: HTMLElement): void;
  onReplayOnboarding?(): void;
  onOpenSource?(messageId: string, botId?: string): void;
}) {
  const id = useId();
  const desktop = desktopSettingsAvailable();
  const remoteDesktop = clientPlatform().kind === 'desktop-remote';
  const native = useDesktopSettings(desktop && open);
  const { drafts, register } = useSettingsDrafts();
  const tab = useRef(initialTab);
  if (open) tab.current = initialTab;
  const selected =
    settingsSections.find((section) => section.label === tab.current) ?? settingsSections[0];
  const section = selected.id;
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState('');
  const [skillImport, setSkillImport] = useState(0);
  const content = useRef<HTMLDivElement | null>(null);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const exitAction = useRef<(() => void) | null>(null);
  const memorySourceView = useRef<{ ownerId: string; view: MemoryNavigationState } | null>(null);
  const allowExit = useRef(false);
  const active = useRef(true);
  const current = useRef({ drafts, busy: false });
  const busy =
    saving || voiceBusy || native.busy || account.saving || drafts.some((draft) => draft.busy);
  current.current = { drafts, busy };
  const changed = drafts.filter((draft) => draft.changes.length);
  const changes = changed.flatMap((draft) => draft.changes);
  const footerChanges = changed.filter((draft) => !draft.inline).flatMap((draft) => draft.changes);
  const recorded = useRef('');
  const runExit = useCallback((action: () => void) => {
    allowExit.current = true;
    action();
    queueMicrotask(() => {
      allowExit.current = false;
    });
  }, []);
  const requestExit = useCallback(
    (action: () => void) => {
      if (current.current.busy) {
        setError('Wait for the current change to finish.');
        return false;
      }
      if (current.current.drafts.some((draft) => draft.changes.length)) {
        exitAction.current = action;
        setLeaving(true);
        setReview(true);
        return false;
      }
      runExit(action);
      return true;
    },
    [runExit],
  );
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    return guardNavigation((path, proceed) => {
      if (allowExit.current || isSettingsPage(path.split(/[?#]/, 1)[0])) return true;
      if (!current.current.busy && !current.current.drafts.some((draft) => draft.changes.length))
        return true;
      requestExit(proceed);
      return false;
    });
  }, [open, requestExit]);
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      if (
        open &&
        (current.current.busy || current.current.drafts.some((draft) => draft.changes.length))
      )
        event.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, [open]);
  function focusSection() {
    const heading = document.getElementById(`${id}-${selected.id}`);
    const target = heading?.checkVisibility()
      ? heading
      : heading?.parentElement?.querySelector<HTMLElement>('[data-vault-title]');
    target?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) {
      setReview(false);
      exitAction.current = null;
      setLeaving(false);
      return;
    }
    setError('');
    memorySourceView.current = null;
    const page = section === 'usage' ? loadUsage : section === 'vault' ? loadVault : undefined;
    const arriving = page && !isLoaded(page);
    const frame = requestAnimationFrame(() => {
      content.current?.scrollTo({ top: 0 });
      if (!arriving) focusSection();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, selected.id, openRequest]);
  useEffect(() => {
    if (!open) return;
    const key = `${openRequest}:${section}`;
    if (recorded.current === key || section === 'usage' || section === 'vault') return;
    recorded.current = key;
    captureAnalytics('settings_viewed', {
      tab: section as AnalyticsProperties<'settings_viewed'>['tab'],
    });
  }, [open, openRequest, section]);
  async function saveAll(leave: boolean) {
    if (current.current.busy) return;
    const scoped = (drafts: RegisteredSettingsDraft[]) =>
      drafts.filter((draft) => leave || !draft.inline);
    const pending = scoped(current.current.drafts).filter((draft) => draft.changes.length);
    setSaving(true);
    setError('');
    let success = true;
    for (const draft of pending) {
      const latest = current.current.drafts.find((entry) => entry.id === draft.id);
      if (!latest || latest.revision !== draft.revision) {
        if (latest?.changes.length) success = false;
        continue;
      }
      try {
        if (!(await draft.save())) success = false;
      } catch (cause) {
        success = false;
        if (active.current) setError(errorMessage(cause));
      }
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (!active.current) return;
    setSaving(false);
    if (!success || scoped(current.current.drafts).some((draft) => draft.changes.length)) {
      setError('Some changes still need attention. Your edits are kept.');
      return;
    }
    setReview(false);
    if (leave && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      setLeaving(false);
      runExit(action);
    }
  }
  function discardAll(leave: boolean) {
    if (current.current.busy) return;
    for (const draft of current.current.drafts) if (leave || !draft.inline) draft.discard();
    setError('');
    setReview(false);
    if (leave && exitAction.current) {
      const action = exitAction.current;
      exitAction.current = null;
      setLeaving(false);
      runExit(action);
    }
  }
  const source = (messageId: string, view: MemoryNavigationState, botId?: string) =>
    requestExit(() => {
      memorySourceView.current = { ownerId: account.user.id, view };
      if (onOpenSource) onOpenSource(messageId, botId);
      else focusMessage(messageId, botId);
    });
  const popup = () => content.current?.closest<HTMLElement>('[role="dialog"]') ?? null;
  const focusLoaded = (item: SectionId) =>
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (item === section && (focused === popup() || focused?.matches('[aria-current="true"]')))
        focusSection();
    });
  const memoryView =
    memorySourceView.current?.ownerId === account.user.id
      ? memorySourceView.current.view
      : undefined;
  function panel(item: SectionId) {
    switch (item) {
      case 'general':
        return (
          <OnDemand load={loadGeneral}>
            {({ GeneralPreferences }) => (
              <GeneralPreferences
                account={account}
                native={native}
                desktop={desktop}
                versionLabel={remoteDesktop ? 'Server version' : 'Version'}
                onReplayOnboarding={onReplayOnboarding && (() => requestExit(onReplayOnboarding))}
              />
            )}
          </OnDemand>
        );
      case 'notifications':
        return (
          <OnDemand load={loadNotifications}>
            {({ NotificationSettings }) => (
              <NotificationSettings ownerId={account.user.id} native={native} desktop={desktop} />
            )}
          </OnDemand>
        );
      case 'models':
        return (
          <OnDemand load={loadModels}>
            {({ ModelSettings, ModelPicker }) => <ModelSettings Picker={ModelPicker} />}
          </OnDemand>
        );
      case 'voice':
        return (
          <OnDemand load={loadVoice}>
            {({ VoiceSettings }) => <VoiceSettings onBusyChange={setVoiceBusy} />}
          </OnDemand>
        );
      case 'memory':
        return (
          <OnDemand load={loadMemory} onReady={() => focusLoaded('memory')}>
            {({ Memory }) => (
              <Memory
                headingId={`${id}-memory`}
                onDone={() => requestExit(() => onOpenChange(false))}
                onOpenSource={source}
                initialView={memoryView}
                onOpenSkills={() => {
                  onSection('Skills');
                  setSkillImport((count) => count + 1);
                }}
              />
            )}
          </OnDemand>
        );
      case 'skills':
        return (
          <OnDemand load={loadMemory}>
            {({ Memory }) => (
              <Memory
                section="skills"
                importRequest={skillImport}
                onDone={() => requestExit(() => onOpenChange(false))}
              />
            )}
          </OnDemand>
        );
      case 'computer':
        return (
          <OnDemand load={loadComputer} onReady={() => focusLoaded('computer')}>
            {({ ComputerUseSettings }) => (
              <ComputerUseSettings hidden={section !== 'computer'} titleId={`${id}-computer`} />
            )}
          </OnDemand>
        );
      case 'privacy':
        return (
          <OnDemand load={loadPrivacy}>
            {({ PrivacySettings }) => (
              <PrivacySettings account={account} busy={busy} requestExit={requestExit} />
            )}
          </OnDemand>
        );
      case 'usage':
        return (
          <OnDemand load={loadUsage}>
            {({ Usage }) => <Usage hidden={section !== 'usage'} titleId={`${id}-usage`} />}
          </OnDemand>
        );
      case 'vault':
        return (
          <OnDemand load={loadVault}>
            {({ Vault }) => (
              <>
                <h2 id={`${id}-vault`} tabIndex={-1}>
                  Vault
                </h2>
                <Vault hidden={section !== 'vault'} />
              </>
            )}
          </OnDemand>
        );
    }
  }
  return (
    <SettingsDraftContext.Provider value={register}>
      <Dialog
        open={open}
        onOpenChange={(next, details) => {
          if (next) return;
          if (
            (details.reason === 'escape-key' && details.event.defaultPrevented) ||
            !requestExit(() => onOpenChange(false))
          )
            details.cancel();
        }}
      >
        <DialogContent
          bare
          className="account-settings settings-dialog"
          initialFocus={() =>
            document.getElementById(`${id}-${section}`) ??
            (section === 'usage' || section === 'vault' ? null : popup())
          }
          finalFocus={false}
        >
          <DialogTitle className="sr-only">Settings</DialogTitle>
          <SettingsNav active={section} onSection={onSection} />
          <div className="settings-main">
            <div className="settings-scroll" ref={content}>
              <div className="account-settings-body">
                {native.error && (
                  <Notice>
                    {native.error}
                    {!native.settings && (
                      <Button variant="ghost" onClick={() => void native.refresh()}>
                        Try again
                      </Button>
                    )}
                  </Notice>
                )}
                <SettingsSections id={id} section={section} panel={panel} />
              </div>
            </div>
            {(footerChanges.length > 0 || error) && (
              <footer className="settings-save-bar">
                <div>
                  {error ? (
                    <p className="settings-save-error" role="alert">
                      {error}
                    </p>
                  ) : (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        exitAction.current = null;
                        setLeaving(false);
                        setReview(true);
                      }}
                    >
                      {footerChanges.length} unsaved{' '}
                      {footerChanges.length === 1 ? 'change' : 'changes'}
                    </Button>
                  )}
                </div>
                {footerChanges.length > 0 && (
                  <div className="settings-save-actions">
                    <Button variant="ghost" disabled={busy} onClick={() => discardAll(false)}>
                      Discard
                    </Button>
                    <Button disabled={busy} onClick={() => void saveAll(false)}>
                      {saving ? 'Saving…' : 'Save changes'}
                    </Button>
                  </div>
                )}
              </footer>
            )}
          </div>
          <Dialog
            open={open && review}
            onOpenChange={(next) => {
              if (!saving) {
                setReview(next);
                if (!next) exitAction.current = null;
                setLeaving(false);
              }
            }}
          >
            <DialogContent className="settings-review-dialog" initialFocus={reviewTitle}>
              <DialogTitle ref={reviewTitle} tabIndex={-1}>
                {leaving ? 'Save your changes?' : 'Unsaved changes'}
              </DialogTitle>
              <DialogDescription>
                {leaving
                  ? 'Review your edits before leaving Settings.'
                  : 'These changes haven’t been saved.'}
              </DialogDescription>
              <dl className="settings-change-list">
                {(leaving ? changes : footerChanges).map((change, index) => (
                  <div key={`${change.label}-${index}`}>
                    <dt>{change.label}</dt>
                    <dd>
                      <span>{change.before || 'Not set'}</span>
                      <ArrowUpRightIcon size="sm" aria-hidden="true" />
                      <strong>{change.after || 'Not set'}</strong>
                    </dd>
                  </div>
                ))}
              </dl>
              {error && <Notice>{error}</Notice>}
              <DialogActions>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setReview(false);
                    exitAction.current = null;
                    setLeaving(false);
                  }}
                >
                  Keep editing
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => discardAll(leaving)}>
                  Discard
                </Button>
                <Button disabled={busy} onClick={() => void saveAll(leaving)}>
                  {saving ? 'Saving…' : leaving ? 'Save and continue' : 'Save changes'}
                </Button>
              </DialogActions>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>
    </SettingsDraftContext.Provider>
  );
}
