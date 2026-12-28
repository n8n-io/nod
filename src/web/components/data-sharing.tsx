import type { ReactNode } from 'react';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import './data-sharing.css';
import { useTranslation } from 'react-i18next';

export const dataSharingDetailsUrl = 'https://nod.n8n.io/docs/trust/privacy/';

function Item({ title, state, children }: { title: string; state?: string; children: ReactNode }) {
  return (
    <li>
      <p className="data-sharing-title">
        <strong>{title}</strong>
        {state && <span>{state}</span>}
      </p>
      <p>{children}</p>
    </li>
  );
}

const state = (on: boolean) => (on ? 'On' : 'Off');

export function DataSharing({
  usage,
  traces,
  className,
}: {
  usage?: boolean;
  traces?: boolean;
  className?: string;
}) {
  const { t } = useTranslation('common');

  return (
    <Dialog>
      <DialogTrigger render={<button type="button" className={className} />}>
        {t('settings:dataSharing.open')}
      </DialogTrigger>
      <DialogContent className="data-sharing">
        <DialogTitle>{t('settings:dataSharing.open')}</DialogTitle>
        <DialogDescription>{t('settings:dataSharing.intro')}</DialogDescription>
        <ul>
          {usage !== undefined && (
            <Item title={t('settings:dataSharing.usageData')} state={state(usage)}>
              On by default for new owners. Your saved choice stays unchanged. Feature use, task
              types, failures, fixed About you choices and survey answers. Survey answers are sent
              as entered and may contain personal details. Chat messages and memory stay out. Usage
              data also includes browser details, screen sizes, and analytics session and window
              IDs. It has no screen recordings or session replays. Your email needs separate
              consent.
            </Item>
          )}
          {traces !== undefined && (
            <Item title={t('settings:dataSharing.traces')} state={state(traces)}>
              Off by default for new owners. With n8n&apos;s default trace service, the Nod team can
              review conversations and app results. A custom trace service sends them to its
              operator. Nod removes personal details it recognizes. Traces can still identify you.
              Traces include a stable analytics ID whenever trace sharing is on, even if usage
              sharing is off. It links traces across conversations. It can also link them to stored
              usage data, About you choices, and an email you gave with consent to updates.
              n8n&apos;s default service keeps them for 14 days and never uses them to train AI
              models.
            </Item>
          )}
          <Item title={t('settings:dataSharing.models')}>
            Your model services receive your conversation and what Nod reads. By default, managed
            app calls pass through n8n&apos;s connection service and Composio, including email
            content.
          </Item>
          <Item title={t('settings:dataSharing.savedSecrets')}>
            {t('settings:dataSharing.savedSecretsBody')}
          </Item>
        </ul>
        <p>
          n8n&apos;s default connection service uses Composio Enterprise with Zero Data Retention
          enabled, so covered calls—including calls through Composio&apos;s own sign-in apps—stay
          out of execution logs. Custom connection services follow their operator&apos;s plan and
          settings. Composio still processes calls and keeps metadata; tool search queries, files
          and trigger events have separate rules.
        </p>
        <p>
          n8n&apos;s default services store usage data and traces in the EU. Custom trace services
          use their operator&apos;s storage and retention rules.
        </p>
        <p>
          With usage sharing on and your consent to updates, n8n&apos;s default services link your
          email address and consent record to usage data in EU PostHog. The default signup service
          also sends the address and signup data to Customer.io in the US. The signup also includes
          fixed About you choices only if you shared them successfully. A failed signup can leave
          data in either service.
        </p>
        <p>
          Turning a switch off stops new sends for that setting. A send already in progress can
          finish. To ask n8n to delete usage data or conversation traces, include your Analytics ID
          from Settings → Privacy &amp; data (and your email, if used) when you write to
          privacy@n8n.io. For a custom trace service, contact its operator.
        </p>
        <DialogActions className="data-sharing-actions">
          <a href={dataSharingDetailsUrl} target="_blank" rel="noreferrer">
            {t('settings:dataSharing.fullDetails')}
          </a>
          <DialogClose render={<Button />}>{t('settings:dataSharing.gotIt')}</DialogClose>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
