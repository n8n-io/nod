import { useId } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '../ui/collapsible';
import { ArrowSquareOutIcon } from '../ui/icons';
import { Checkbox } from '../ui/checkbox';
import { Button, ButtonLink } from '../ui/button';
import { Field } from '../ui/field';
import { Input } from '../ui/input';

export { TelegramLink, TelegramSetup } from './telegram-setup';
export { WhatsAppSetup, whatsappSetupHeading } from './whatsapp-setup';

function ExternalLinkText({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      className="text-link channel-external-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ArrowSquareOutIcon />
    </a>
  );
}

export function TelegramChat({ url }: { url: string }) {
  const id = useId();
  return (
    <Collapsible className="channel-chat" render={<section aria-labelledby={`${id}-title`} />}>
      <h3 id={`${id}-title`}>Chat from Telegram</h3>
      <div className="channel-chat-actions">
        <ButtonLink href={url} target="_blank" rel="noopener noreferrer">
          Open on this computer
          <ArrowSquareOutIcon aria-hidden="true" />
        </ButtonLink>
        <CollapsibleTrigger render={<Button variant="secondary" />}>
          Scan on phone
        </CollapsibleTrigger>
      </div>
      <CollapsiblePanel className="channel-chat-phone">
        <div className="channel-chat-qr" data-analytics-private>
          <QRCodeSVG
            value={url}
            size={160}
            marginSize={4}
            level="M"
            role="img"
            title="Open your Telegram bot on your phone"
          />
        </div>
        <p>Scan with your phone camera to open this bot in Telegram.</p>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function ChannelSetupStep({
  step,
  fields,
  onField,
  policy,
  onPolicy,
}: {
  step: number;
  fields: Record<string, string>;
  onField(name: string, value: string): void;
  policy: boolean;
  onPolicy(value: boolean): void;
}) {
  const field = (name: string) => ({
    value: fields[name] ?? '',
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onField(name, event.target.value),
  });
  if (step === 0)
    return (
      <>
        <p>
          Use a business bot number with Meta’s WhatsApp Cloud API. This does not connect your
          personal WhatsApp inbox.
        </p>
        <ul className="channel-requirements">
          <li>A Meta app with WhatsApp enabled</li>
          <li>A business sender number and its credentials</li>
          <li>A public HTTPS callback for messages</li>
        </ul>
        <p>
          Replies are available for 24 hours after your message. Delayed proactive messages are not
          supported.
        </p>
        <label className="channel-policy">
          <Checkbox checked={policy} required onCheckedChange={onPolicy} />
          <span>
            I have checked that my use is allowed under the{' '}
            <ExternalLinkText href="https://www.whatsapp.com/legal/business-solution-terms">
              current WhatsApp terms
            </ExternalLinkText>
            .
          </span>
        </label>
      </>
    );
  if (step === 1)
    return (
      <>
        <Field
          label="Business phone number ID"
          hint="Find the sender ID in Meta’s WhatsApp API setup. This is not the phone number itself."
        >
          <Input
            inputMode="numeric"
            pattern="[0-9]+"
            required
            autoFocus
            {...field('phoneNumberId')}
          />
        </Field>
        <Field
          label="Your WhatsApp number"
          hint="International digits without +. Only messages from this number are accepted."
        >
          <Input
            inputMode="tel"
            pattern="[0-9]{7,15}"
            placeholder="351910000000"
            required
            {...field('allowedNumber')}
          />
        </Field>
      </>
    );
  if (step === 2)
    return (
      <>
        <p>Copy these from your Meta app. They stay outside chat and are encrypted when saved.</p>
        <Field label="Business access token">
          <Input type="password" autoComplete="off" required autoFocus {...field('accessToken')} />
        </Field>
        <Field label="Meta app secret">
          <Input type="password" autoComplete="off" required {...field('appSecret')} />
        </Field>
      </>
    );
  return (
    <>
      <p>
        Use these same callback settings in Meta, then subscribe the app to messages. Expose only
        this route; keep the rest of Nod private.
      </p>
      <Field
        label="Public HTTPS callback"
        hint="You can leave this blank and finish delivery setup later."
      >
        <Input
          type="url"
          pattern="https://.*"
          placeholder="https://your-domain.example/api/webhooks/whatsapp"
          autoFocus
          {...field('webhookUrl')}
        />
      </Field>
      <Field
        label="Webhook verification token"
        hint="Choose 16–256 letters, digits, underscores or hyphens. Use the same token in Meta; it will not be shown again."
      >
        <Input
          type="password"
          autoComplete="off"
          minLength={16}
          maxLength={256}
          pattern="[A-Za-z0-9_-]{16,256}"
          required
          {...field('verifyToken')}
        />
      </Field>
    </>
  );
}
