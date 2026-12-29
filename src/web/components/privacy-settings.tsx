import { useEffect, useRef, useState } from 'react';
import type { AccountControls } from './account-menu';
import { DataSharing } from './data-sharing';
import { LocalFilesSettings } from './local-files-settings';
import { useSettingsDraft } from './settings-drafts';
import { ToolOutputRetention } from './tool-output-retention';
import { Button } from '../ui/button';
import { CheckIcon, CopyIcon } from '../ui/common-icons';
import { Notice } from '../ui/notice';
import { SettingRow } from '../ui/setting-row';
import { Switch } from '../ui/switch';
import { errorMessage } from '../lib/api';
import { clientPlatform, desktopRuntimeAvailable, removeDesktopData } from '../lib/desktop';

const deletionRequest =
  'To request deletion of your usage data or conversation traces, send this ID, and your email if you shared it, to';

export function PrivacySettings({
  account,
  busy,
  requestExit,
}: {
  account: AccountControls;
  busy: boolean;
  requestExit(action: () => void): void;
}) {
  const remoteDesktop = clientPlatform().kind === 'desktop-remote';
  const [privacyError, setPrivacyError] = useState('');
  const [analyticsIdCopied, setAnalyticsIdCopied] = useState(false);
  const [removing, setRemoving] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!analyticsIdCopied) return;
    const timer = setTimeout(() => setAnalyticsIdCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [analyticsIdCopied]);
  useSettingsDraft('remove-data', {
    changes: [],
    busy: removing,
    save: async () => false,
    discard: () => {},
  });
  return (
    <>
      <DataSharing
        className="text-link settings-data-sharing"
        usage={account.usageData}
        traces={account.traces}
      />
      <section className="account-region">
        <SettingRow
          label="Share usage data"
          description="Help improve Nod by sharing how you use the app, your onboarding answers, and your email if you gave it. Chat messages and screen recordings are excluded."
        >
          <Switch
            checked={account.usageData}
            readOnly={account.saving}
            aria-label="Share usage data"
            onCheckedChange={(usageData) => {
              setPrivacyError('');
              void account.onUsageData(usageData).catch((cause) => {
                if (active.current) setPrivacyError(errorMessage(cause));
              });
            }}
          />
        </SettingRow>
      </section>
      {account.traces !== undefined && (
        <section className="account-region">
          <SettingRow
            label="Share conversation traces"
            description="Help improve replies. Kept for 14 days. Never used to train AI models."
          >
            <Switch
              checked={account.traces}
              readOnly={account.saving}
              aria-label="Share conversation traces"
              onCheckedChange={(traces) => {
                setPrivacyError('');
                void account.onTraces(traces).catch((cause) => {
                  if (active.current) setPrivacyError(errorMessage(cause));
                });
              }}
            />
          </SettingRow>
        </section>
      )}
      {account.analyticsId && (
        <section className="account-region">
          <SettingRow
            label={remoteDesktop ? 'Server Analytics ID' : 'Analytics ID'}
            description={
              <>
                {deletionRequest} <a href="mailto:privacy@n8n.io">privacy@n8n.io</a>.{' '}
                {remoteDesktop
                  ? 'Also include your Desktop Analytics ID (from Nod → Copy Desktop Analytics ID in the menu bar) to remove desktop app events.'
                  : 'Copy your ID before clearing local data. Clearing it also removes your ID.'}
              </>
            }
          >
            <Button
              variant="secondary"
              onClick={() => {
                setPrivacyError('');
                const id = account.analyticsId!;
                const copy = navigator.clipboard?.writeText(id);
                if (!copy) {
                  setPrivacyError(`Copy is not available here. Your ID is ${id}`);
                  return;
                }
                void copy.then(
                  () => {
                    if (active.current) setAnalyticsIdCopied(true);
                  },
                  (cause) => {
                    if (active.current)
                      setPrivacyError(
                        `Could not copy your ID: ${errorMessage(cause)} Your ID is ${id}`,
                      );
                  },
                );
              }}
            >
              {analyticsIdCopied ? (
                <CheckIcon size="sm" aria-hidden="true" />
              ) : (
                <CopyIcon size="sm" aria-hidden="true" />
              )}
              {analyticsIdCopied ? 'Copied' : 'Copy ID'}
            </Button>
          </SettingRow>
        </section>
      )}
      <LocalFilesSettings />
      {account.onToolOutputRetention && (
        <ToolOutputRetention
          days={account.toolOutputRetentionDays ?? 0}
          disabled={account.saving}
          onSave={account.onToolOutputRetention}
        />
      )}
      {desktopRuntimeAvailable() && (
        <section className="account-region">
          <SettingRow
            label="Remove all data"
            description="Erase the data on this computer, including your Analytics ID, and start setup again."
          >
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                requestExit(() => {
                  setRemoving(true);
                  setPrivacyError('');
                  void removeDesktopData()
                    .catch((cause) => {
                      if (active.current) setPrivacyError(errorMessage(cause));
                    })
                    .finally(() => {
                      if (active.current) setRemoving(false);
                    });
                })
              }
            >
              Remove all data
            </Button>
          </SettingRow>
        </section>
      )}
      {privacyError && <Notice>{privacyError}</Notice>}
    </>
  );
}
