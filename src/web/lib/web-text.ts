type Formatter = (key: string, params?: Record<string, unknown>) => string;

let formatter: Formatter | undefined;

export function setWebTextFormatter(next: Formatter) {
  formatter = next;
}

export function webText(key: string, fallback: string, params?: Record<string, unknown>) {
  const value = formatter?.(key, params);
  return value && value !== key ? value : fallback;
}
