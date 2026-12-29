import { popups } from './popup';
import type { PreviewCard as PreviewCardPrimitive } from '@base-ui/react/preview-card';

const kit = popups(() => import('./preview-card-kit'));
const base = kit.define({ tag: 'a', opens: 'hover', idle: () => ({}) });

export const PreviewCard = {
  ...base,
  Positioner: kit.part('Positioner'),
  Popup: kit.part('Popup'),
} as unknown as Pick<typeof PreviewCardPrimitive, 'Root' | 'Trigger' | 'Positioner' | 'Popup'>;
export const PreviewCardPortal = base.Portal;
export const useClosePreviewCard = () => {
  const shell = kit.useShell();
  return () => shell?.handle?.close?.();
};
