import { shorten } from '../../shared/text.ts';
import { responseError } from './api';
import { requestAccess } from './session';

export async function connectToServer(value: string, onConnected: () => Promise<boolean>) {
  const key = value.trim();
  const reason = (message: string) => shorten(message.replaceAll(key, '[redacted]'), 200);
  try {
    const response = await requestAccess(key);
    if (!response.ok) {
      if (response.status === 401) return 'Check your token and try again.';
      const { message } = await responseError(response);
      return `Could not connect (HTTP ${response.status}): ${reason(message)}`;
    }
    if (!(await onConnected())) return 'The server session could not be opened.';
    return '';
  } catch (cause) {
    return cause instanceof Error
      ? `Could not connect: ${reason(cause.message)}`
      : 'Could not connect. Try again.';
  }
}
