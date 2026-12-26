import * as React from 'react';
import { Toggle as TogglePrimitive } from '@base-ui/react/toggle';
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group';

const ToggleGroupValue = React.createContext<readonly string[]>([]);

export function ToggleGroup<Value extends string>(props: ToggleGroupPrimitive.Props<Value>) {
  return (
    <ToggleGroupValue.Provider value={props.value ?? []}>
      <ToggleGroupPrimitive {...props} />
    </ToggleGroupValue.Provider>
  );
}

export function Toggle<Value extends string>(props: TogglePrimitive.Props<Value>) {
  const pressed = React.useContext(ToggleGroupValue);
  return (
    <TogglePrimitive
      {...props}
      data-composite-item-active={props.value && pressed.includes(props.value) ? '' : undefined}
    />
  );
}
