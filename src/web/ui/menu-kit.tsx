import type { ReactElement } from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { Menu } from '@base-ui/react/menu';
import { createTunnel, type Tunnel } from './tunnel';

export const Root = Menu.Root;
export const Trigger = Menu.Trigger;
export const Portal = Menu.Portal;
export const Positioner = Menu.Positioner;
export const Popup = Menu.Popup;
export const Item = Menu.Item;
export const RadioGroup = Menu.RadioGroup;
export const RadioItem = Menu.RadioItem;
export const RadioItemIndicator = Menu.RadioItemIndicator;
export const createHandle = Menu.createHandle;

type Handle = { handle: Tunnel<ContextMenu.Trigger.Props> };

export const createContextHandle = createTunnel<ContextMenu.Trigger.Props>;

export function ContextTrigger({ handle, ...props }: ContextMenu.Trigger.Props & Handle) {
  handle.useSet(props);
  return null;
}

export function ContextRoot({
  handle,
  children,
  ...root
}: Omit<ContextMenu.Root.Props, 'children'> &
  Handle & { children(details: object): ReactElement }) {
  const trigger = handle.use();
  return (
    <ContextMenu.Root {...root}>
      {trigger && <ContextMenu.Trigger {...trigger} />}
      {children({})}
    </ContextMenu.Root>
  );
}
