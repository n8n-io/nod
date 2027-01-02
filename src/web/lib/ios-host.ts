export const iosHost =
  typeof window === 'undefined'
    ? undefined
    : (
        window as Window & {
          webkit?: { messageHandlers?: { nodIOS?: { postMessage(message: unknown): void } } };
        }
      ).webkit?.messageHandlers?.nodIOS;
