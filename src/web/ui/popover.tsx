import type { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { popups } from './popup';

const kit = popups(() => import('./popover-kit'));

export const loadPopover = kit.load;
export const Popover = {
  ...kit.define({
    tag: 'button',
    idle: () => ({
      type: 'button',
      tabIndex: 0,
      'data-base-ui-click-trigger': '',
      'aria-haspopup': 'dialog',
      'aria-expanded': false,
    }),
  }),
  Positioner: kit.part('Positioner'),
  Popup: kit.part('Popup'),
  Arrow: kit.part('Arrow'),
  Close: kit.part('Close'),
} as unknown as Pick<
  typeof PopoverPrimitive,
  'Root' | 'Trigger' | 'Portal' | 'Positioner' | 'Popup' | 'Arrow' | 'Close'
>;
