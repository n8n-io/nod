import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { ChannelLinkStatus } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/date-format';
import { Check, ExternalLink, LoaderCircle } from './icons';
import { Button, Notice } from './ui';
import { Viewfinder, Waiting } from './whatsapp-setup';

const registration = '/api/channel-settings/feishu/registration';

export function FeishuSetup({
  ready,
  upgrade = false,
  onConnected,
}: {
  ready: boolean;
  upgrade?: boolean;
  onConnected(): void;
}) {
  const [status, setStatus] = useState<ChannelLinkStatus>();
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const latest = useRef<ChannelLinkStatus | undefined>(undefined);
  const connected = useRef(onConnected);
  connected.current = onConnected;

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    const show = (next: ChannelLinkStatus) => {
      latest.current = next;
      setStatus(next);
      setFailure('');
      if (next.state === 'connected') connected.current();
      else if (next.state === 'awaiting_scan' || next.state === 'connecting')
        timer = setTimeout(() => void poll(), 2000);
    };
    async function poll() {
      try {
        const next = await api<ChannelLinkStatus>(registration, {
          signal: signal(),
          cache: 'no-store',
        });
        if (!controller.signal.aborted) show(next);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setFailure(errorMessage(cause));
        timer = setTimeout(() => void poll(), 2000);
      }
    }
    latest.current = undefined;
    setStatus(undefined);
    setFailure('');
    void api<ChannelLinkStatus>(registration, {
      method: 'POST',
      body: JSON.stringify(upgrade ? { upgrade: true } : {}),
      signal: controller.signal,
    }).then(
      (started) => {
        if (!controller.signal.aborted) show(started);
      },
      (cause: unknown) => {
        if (!controller.signal.aborted) setFailure(errorMessage(cause));
      },
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
      const last = latest.current;
      if (last?.pairingId && last.state === 'awaiting_scan')
        void api(registration, {
          method: 'DELETE',
          body: JSON.stringify({ pairingId: last.pairingId }),
        }).catch(() => {});
    };
  }, [ready, upgrade, attempt]);

  const state = status?.state;
  const scanning = state === 'awaiting_scan' && Boolean(status?.qr);
  const done = state === 'connected';
  const ended = state === 'failed' || state === 'expired' || (!status && Boolean(failure));
  return (
    <div className="channel-wizard-step whatsapp-setup" data-analytics-private>
      <ol className="whatsapp-link-steps" data-done={done || undefined}>
        <li>
          <span className="whatsapp-step-marker">1</span>
          <span>Open Feishu or Lark on your phone.</span>
        </li>
        <li>
          <span className="whatsapp-step-marker">2</span>
          <span>
            {upgrade ? (
              <>
                Scan this code with the Feishu account connected to Nod and approve the new
                permissions for the <strong>Nod</strong> app.
              </>
            ) : (
              <>
                Scan this code and approve creating the <strong>Nod</strong> app.
              </>
            )}
          </span>
        </li>
        <li>
          <span className="whatsapp-step-marker">
            {done ? <Check size={14} aria-hidden="true" /> : 3}
          </span>
          <span>
            {upgrade
              ? 'Nod saves the new permissions. Your Feishu chat with Nod stays the same.'
              : 'Nod sends you a message in Feishu. Reply there to chat.'}
          </span>
        </li>
      </ol>
      <section
        className="whatsapp-panel"
        data-done={done || undefined}
        data-attention={ended || undefined}
      >
        <Viewfinder done={done}>
          {scanning ? (
            <QRCodeSVG
              className="whatsapp-qr"
              value={status!.qr!}
              size={128}
              marginSize={0}
              level="M"
              title={
                upgrade
                  ? 'Update the Nod app permissions in Feishu'
                  : 'Create the Nod app in Feishu'
              }
            />
          ) : (
            <LoaderCircle className="whatsapp-spinner" size={28} aria-hidden="true" />
          )}
        </Viewfinder>
        {done ? (
          <p className="whatsapp-pill" role="status">
            Connected
          </p>
        ) : ended ? (
          <p className="whatsapp-pill" role="status" data-attention>
            {state === 'expired'
              ? 'The code expired.'
              : upgrade
                ? 'The upgrade did not finish.'
                : 'Setup did not finish.'}
          </p>
        ) : (
          <Waiting>
            {scanning
              ? 'Waiting for you to scan…'
              : state === 'connecting'
                ? upgrade
                  ? 'Saving the new permissions…'
                  : 'Sending your first message…'
                : 'Preparing a code…'}
          </Waiting>
        )}
      </section>
      {(status?.error || failure) && <Notice>{status?.error || failure}</Notice>}
      {ended ? (
        <div className="channel-wizard-actions">
          <Button onClick={() => setAttempt((value) => value + 1)}>Start again</Button>
        </div>
      ) : scanning ? (
        <>
          <a
            className="whatsapp-setup-link channel-external-link"
            href={status!.qr}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in Feishu on this computer
            <ExternalLink size={16} aria-hidden="true" />
          </a>
          <p className="whatsapp-setup-hint">
            {upgrade
              ? 'Closing this window cancels the upgrade. Your connection stays as it is.'
              : 'Closing this window cancels setup.'}
            {status?.expiresAt ? ` The code works until ${formatDateTime(status.expiresAt)}.` : ''}
          </p>
        </>
      ) : null}
    </div>
  );
}
