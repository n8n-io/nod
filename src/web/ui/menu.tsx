import type { ContextMenu as ContextMenuPrimitive } from '@base-ui/react/context-menu';
import type { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { popups } from './popup';

const kit = popups(() => import('./menu-kit'));

export const Menu = {
  ...kit.define({
    tag: 'button',
    arrows: true,
    idle: () => ({
      type: 'button',
      tabIndex: 0,
      'aria-haspopup': 'menu',
      'aria-expanded': false,
    }),
  }),
  Positioner: kit.part('Positioner'),
  Popup: kit.part('Popup'),
  Item: kit.part('Item'),
  RadioGroup: kit.part('RadioGroup'),
  RadioItem: kit.part('RadioItem'),
  RadioItemIndicator: kit.part('RadioItemIndicator'),
} as unknown as Pick<
  typeof MenuPrimitive,
  | 'Root'
  | 'Trigger'
  | 'Portal'
  | 'Positioner'
  | 'Popup'
  | 'Item'
  | 'RadioGroup'
  | 'RadioItem'
  | 'RadioItemIndicator'
>;

export const ContextMenu = kit.define({
  tag: 'div',
  opens: 'context',
  names: { Root: 'ContextRoot', Trigger: 'ContextTrigger', createHandle: 'createContextHandle' },
  idle: () => ({ style: { WebkitTouchCallout: 'none' } }),
}) as unknown as Pick<typeof ContextMenuPrimitive, 'Root' | 'Trigger'>;
