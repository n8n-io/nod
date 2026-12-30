import type { TFunction } from 'i18next';
import englishCommon from './locales/en/common.json' with { type: 'json' };

const browserErrors = englishCommon.server.browserErrors;

export type BrowserErrorCode = keyof typeof browserErrors;
export const browserErrorCodes = Object.keys(browserErrors) as [
  BrowserErrorCode,
  ...BrowserErrorCode[],
];

export function browserErrorMessageKey(code: unknown): string | undefined {
  return typeof code === 'string' && Object.hasOwn(browserErrors, code)
    ? `common:server.browserErrors.${code as BrowserErrorCode}`
    : undefined;
}

export function browserErrorMessage(code: unknown, t?: TFunction<'common'>): string | undefined {
  const key = browserErrorMessageKey(code);
  if (!key) return undefined;
  return t ? t(key) : browserErrors[code as BrowserErrorCode];
}
