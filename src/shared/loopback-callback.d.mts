export function validLoopback(value: string): boolean;
export function listenForCallback(
  uri: string,
  state: string,
  callback: URL,
  closed: () => void,
): Promise<() => void>;
