import { createLarkChannel, registerApp, type RegisterAppOptions } from '@larksuite/channel';
import { z } from 'zod';
import {
  ChannelSetupFailure,
  feishuAppId,
  feishuDomains,
  feishuOpenId,
  type ChannelRegistration,
  type ChannelSetupConfiguration,
  type ChannelSetupVerifier,
} from '../../ports/channel-settings.ts';
import { feishuChannelOptions, feishuFailure, type FeishuChannel } from './index.ts';

const registration = z.object({
  client_id: z.string().regex(feishuAppId),
  client_secret: z.string().min(1).max(512),
  user_info: z
    .object({
      open_id: z.string().regex(feishuOpenId).optional(),
      tenant_brand: z.enum(feishuDomains).optional(),
    })
    .optional(),
});

function registrationFailure(error: unknown) {
  if (error instanceof ChannelSetupFailure) return error;
  const ended = z.object({ code: z.string(), description: z.string().optional() }).safeParse(error);
  if (ended.success && !(error instanceof Error)) {
    if (ended.data.code === 'expired_token') return new ChannelSetupFailure('registration_expired');
    if (ended.data.code === 'abort') return new ChannelSetupFailure('pairing_unavailable');
    return new ChannelSetupFailure(
      'verification_failed',
      ended.data.code === 'access_denied'
        ? 'Feishu app creation was declined in Feishu (access_denied).'
        : `Feishu app registration failed (${ended.data.code})${ended.data.description ? `: ${ended.data.description.slice(0, 300)}` : ''}.`,
    );
  }
  return new ChannelSetupFailure(
    'verification_failed',
    feishuFailure('Feishu app registration', error).message,
  );
}

export function createFeishuRegistration(
  options: { register?: (options: RegisterAppOptions) => ReturnType<typeof registerApp> } = {},
): ChannelRegistration {
  return {
    async begin(signal) {
      let ready: (info: { url: string; expireIn: number }) => void = () => {};
      const shown = new Promise<{ url: string; expireIn: number }>((resolve) => {
        ready = resolve;
      });
      const result: Promise<ChannelSetupConfiguration> = (options.register ?? registerApp)({
        createOnly: true,
        appPreset: { name: 'Nod', desc: 'Chat with your Nod assistant.' },
        source: 'nod',
        signal,
        onQRCodeReady: (info) => ready(info),
      }).then(
        (value) => {
          const parsed = registration.safeParse(value);
          if (!parsed.success)
            throw new ChannelSetupFailure(
              'verification_failed',
              'Feishu returned app credentials Nod could not read.',
            );
          const openId = parsed.data.user_info?.open_id;
          if (!openId)
            throw new ChannelSetupFailure(
              'verification_failed',
              'Feishu did not return the account that scanned the code.',
            );
          return {
            environment: {
              FEISHU_ENABLED: 'true',
              FEISHU_APP_ID: parsed.data.client_id,
              FEISHU_APP_SECRET: parsed.data.client_secret,
              FEISHU_ALLOWED_OPEN_ID: openId,
              FEISHU_DOMAIN: parsed.data.user_info?.tenant_brand ?? 'feishu',
            },
            summary: { provider: 'feishu', enabled: true },
          };
        },
        (error: unknown) => {
          throw registrationFailure(error);
        },
      );
      void result.catch(() => {});
      const info = await Promise.race([shown, result.then(() => undefined)]);
      if (!info)
        throw new ChannelSetupFailure(
          'verification_failed',
          'Feishu finished registration before showing a code.',
        );
      if (!/^https:\/\//.test(info.url))
        throw new ChannelSetupFailure(
          'verification_failed',
          'Feishu returned an invalid setup link.',
        );
      return {
        qr: info.url,
        expiresAt: new Date(Date.now() + Math.min(Math.max(info.expireIn, 60), 3600) * 1000),
        result,
      };
    },
  };
}

export function createFeishuSetupVerifier(
  options: {
    createChannel?: (options: ReturnType<typeof feishuChannelOptions>) => FeishuChannel;
  } = {},
): ChannelSetupVerifier {
  return {
    async verify() {
      throw new ChannelSetupFailure('invalid_input');
    },
    async confirm(provider, environment, text) {
      if (
        provider !== 'feishu' ||
        !feishuAppId.test(environment.FEISHU_APP_ID ?? '') ||
        !environment.FEISHU_APP_SECRET ||
        !feishuOpenId.test(environment.FEISHU_ALLOWED_OPEN_ID ?? '')
      )
        throw new ChannelSetupFailure('invalid_input');
      const channel = (options.createChannel ?? createLarkChannel)(
        feishuChannelOptions({
          appId: environment.FEISHU_APP_ID!,
          appSecret: environment.FEISHU_APP_SECRET,
          domain: environment.FEISHU_DOMAIN,
        }),
      );
      try {
        await channel.send(environment.FEISHU_ALLOWED_OPEN_ID!, { text });
      } catch (error) {
        throw new ChannelSetupFailure(
          'activation_pending',
          feishuFailure('The Feishu confirmation message', error, [environment.FEISHU_APP_SECRET])
            .message,
        );
      }
    },
  };
}
