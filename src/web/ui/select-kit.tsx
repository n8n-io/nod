import type { ReactElement } from 'react';
import { Select } from '@base-ui/react/select';
import { createTunnel, type Tunnel } from './tunnel';

export const Portal = Select.Portal;
export const Positioner = Select.Positioner;
export const Popup = Select.Popup;
export const Input = Select.Input;
export const Clear = Select.Clear;
export const Empty = Select.Empty;
export const List = Select.List;
export const Item = Select.Item;
export const ItemText = Select.ItemText;
export const ItemIndicator = Select.ItemIndicator;

type Handle = { handle: Tunnel<Select.Trigger.Props> };

export const createHandle = createTunnel<Select.Trigger.Props>;

export function Trigger({ handle, ...props }: Select.Trigger.Props & Handle) {
  handle.useSet(props);
  return null;
}

export function Root({
  handle,
  filter,
  children,
  ...root
}: Omit<Select.Root.Props<string, boolean>, 'children'> &
  Handle & { filter?: string; children(details: object): ReactElement }) {
  const trigger = handle.use();
  const { contains } = Select.useFilter();
  const select = (
    <Select.Root {...root}>
      {trigger && <Select.Trigger {...trigger} />}
      {children({})}
    </Select.Root>
  );
  return filter ? (
    <Select.FilterProvider
      autoHighlight
      filter={(text, query) => query.split(/\s+/).every((word) => contains(text, word))}
    >
      {select}
    </Select.FilterProvider>
  ) : (
    select
  );
}
