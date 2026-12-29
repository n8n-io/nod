const touchKeyboardQuery = '(hover: none) and (pointer: coarse)';

export function touchKeyboard() {
  return typeof window !== 'undefined' && window.matchMedia?.(touchKeyboardQuery).matches === true;
}

export function subscribeTouchKeyboard(change: () => void) {
  const query = typeof window === 'undefined' ? undefined : window.matchMedia?.(touchKeyboardQuery);
  query?.addEventListener('change', change);
  return () => query?.removeEventListener('change', change);
}
