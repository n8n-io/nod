import { useEffect, useId, useRef, useState } from 'react';
import type { AccountPreferences } from '../../shared/account';
import type { useDesktopSettings } from './desktop-settings';
import { BrowserNotificationSettings } from './browser-notifications';
import { useSettingsDraft } from './settings-drafts';
import { Button } from '../ui/button';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { SettingRow } from '../ui/setting-row';
import { Switch } from '../ui/switch';
import { TimePicker } from '../ui/time-picker';
import { usePageData } from '../hooks/use-page-data';
import { errorMessage } from '../lib/api';
import { dateFormatFrom } from '../lib/date-format';
import { savePreferences } from '../lib/preferences';

export function NotificationSettings({
  ownerId,
  native,
  desktop,
}: {
  ownerId: string;
  native: ReturnType<typeof useDesktopSettings>;
  desktop: boolean;
}) {
  return (
    <>
      {desktop ? (
        <section className="account-region">
          <SettingRow
            label="Notifications"
            description="If they don’t appear, check your computer’s notification and Focus settings."
          >
            <Switch
              checked={native.settings?.notifications ?? false}
              disabled={!native.settings}
              readOnly={native.busy}
              aria-label="Notifications"
              onCheckedChange={(notifications) =>
                void native.save({ notifications }).catch(() => {})
              }
            />
          </SettingRow>
          <SettingRow label="Play a sound">
            <Switch
              checked={native.settings?.notificationSound ?? false}
              disabled={!native.settings?.notifications}
              readOnly={native.busy}
              aria-label="Play a sound"
              onCheckedChange={(notificationSound) =>
                void native.save({ notificationSound }).catch(() => {})
              }
            />
          </SettingRow>
        </section>
      ) : (
        <BrowserNotificationSettings ownerId={ownerId} />
      )}
      <QuietHours />
    </>
  );
}

function QuietHours() {
  const {
    data,
    loading,
    error: loadError,
    refresh,
  } = usePageData<AccountPreferences>('/api/preferences');
  const [pending, setPending] = useState<Partial<AccountPreferences>>({});
  const [errors, setErrors] = useState<Partial<Record<keyof AccountPreferences, string>>>({});
  const active = useRef(true);
  const sequence = useRef(0);
  const latest = useRef<Partial<Record<keyof AccountPreferences, number>>>({});
  const waiting = useRef(new Map<keyof AccountPreferences, ReturnType<typeof setTimeout>>());
  const id = useId();
  useEffect(() => {
    active.current = true;
    const timers = waiting.current;
    return () => {
      active.current = false;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  useSettingsDraft('quiet-hours', {
    changes: [],
    busy: Object.keys(pending).length > 0,
    save: async () => !Object.keys(pending).length,
    discard: () => {},
  });
  const draft = data && { ...data, ...pending };
  const format = data ? dateFormatFrom(data) : null;
  const error = Object.values(errors).find(Boolean) ?? '';
  function finish(keys: Array<keyof AccountPreferences>, request: number, message: string) {
    if (!active.current) return;
    const current = keys.filter(
      (key) => latest.current[key] === request && !waiting.current.has(key),
    );
    if (!current.length) return;
    setPending((values) =>
      Object.fromEntries(
        Object.entries(values).filter(
          ([key]) => !current.includes(key as keyof AccountPreferences),
        ),
      ),
    );
    setErrors((values) => {
      const nextErrors = { ...values };
      for (const key of current) {
        if (message) nextErrors[key] = message;
        else delete nextErrors[key];
      }
      return nextErrors;
    });
  }
  function send(next: Partial<AccountPreferences>) {
    const keys = Object.keys(next) as Array<keyof AccountPreferences>;
    const request = ++sequence.current;
    for (const key of keys) {
      latest.current[key] = request;
      waiting.current.delete(key);
    }
    savePreferences(next).then(
      () => finish(keys, request, ''),
      (cause) => finish(keys, request, errorMessage(cause)),
    );
  }
  function change(next: Partial<AccountPreferences>, delay = 0) {
    setPending((current) => ({ ...current, ...next }));
    const keys = Object.keys(next) as Array<keyof AccountPreferences>;
    for (const key of keys) clearTimeout(waiting.current.get(key));
    if (!delay) return send(next);
    const timer = setTimeout(() => send(next), delay);
    for (const key of keys) waiting.current.set(key, timer);
  }
  if (!data || !draft || !format)
    return loading ? (
      <Loading />
    ) : (
      <Notice>
        {loadError || 'Quiet hours could not be loaded.'}
        <Button variant="ghost" onClick={() => void refresh()}>
          Try again
        </Button>
      </Notice>
    );
  return (
    <section className="account-region account-quiet-hours">
      <SettingRow
        label="Quiet hours"
        labelId={`${id}-heading`}
        description="Pause routine proactive work and notifications during these hours."
      >
        <Switch
          checked={draft.quietHoursEnabled}
          aria-labelledby={`${id}-heading`}
          onCheckedChange={(quietHoursEnabled) => change({ quietHoursEnabled })}
        />
      </SettingRow>
      {draft.quietHoursEnabled && (
        <div className="account-quiet-times">
          <TimePicker
            label="From"
            format={format}
            value={draft.quietStart}
            onChange={(quietStart) => change({ quietStart }, 600)}
          />
          <TimePicker
            label="Until"
            format={format}
            value={draft.quietEnd}
            onChange={(quietEnd) => change({ quietEnd }, 600)}
          />
        </div>
      )}
      {error && <Notice>{error}</Notice>}
    </section>
  );
}
