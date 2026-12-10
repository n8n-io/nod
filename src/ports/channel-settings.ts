import type { ChannelProvider, ChannelSetupSummary } from '../shared/contracts.ts';

export const telegramUserId = /^[1-9]\d{0,15}$/;
export const telegramSecret = /^[A-Za-z0-9_-]{16,256}$/;
export const feishuOpenId = /^ou_[A-Za-z0-9]{1,64}$/;
export const feishuAppId = /^cli_[A-Za-z0-9]{1,64}$/;
export const feishuDomains = ['feishu', 'lark'] as const;
export const feishuPermissions = 2;
export interface ChannelSetupConfiguration {
  environment: Record<string, string>;
  summary: ChannelSetupSummary;
}
export interface ChannelSetupVerifier {
  verify(provider: ChannelProvider, input: unknown): Promise<ChannelSetupConfiguration>;
  register?(provider: ChannelProvider, configuration: ChannelSetupConfiguration): Promise<void>;
  unregister?(provider: ChannelProvider, environment: Record<string, string>): Promise<void>;
  confirm?(
    provider: ChannelProvider,
    environment: Record<string, string>,
    text: string,
  ): Promise<void>;
}
export interface ChannelRegistrationStart {
  qr: string;
  expiresAt: Date;
  result: Promise<ChannelSetupConfiguration>;
}
export interface ChannelRegistration {
  begin(signal: AbortSignal, upgrade?: { appId: string }): Promise<ChannelRegistrationStart>;
}
export class ChannelSetupFailure extends Error {
  constructor(
    readonly reason:
      | 'invalid_input'
      | 'verification_failed'
      | 'existing_webhook'
      | 'webhook_failed'
      | 'activation_pending'
      | 'server_managed'
      | 'pairing_unavailable'
      | 'registration_expired',
    readonly details?: string,
  ) {
    super(reason);
  }
}
