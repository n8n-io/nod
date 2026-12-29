import { createContext, useContext, type ComponentProps, type ReactElement } from 'react';
import { mergeProps, renderControl } from './props';
import { rovingItem, useRoving } from './roving';

const Group = createContext<{
  value: readonly string[];
  disabled?: boolean;
  set(value: string, pressed: boolean): void;
} | null>(null);

export type ToggleGroupProps<Value extends string> = Omit<ComponentProps<'div'>, 'ref'> & {
  value: readonly Value[];
  onValueChange(value: Value[]): void;
  multiple?: boolean;
  disabled?: boolean;
};

export function ToggleGroup<Value extends string>({
  value,
  onValueChange,
  multiple,
  disabled,
  ...props
}: ToggleGroupProps<Value>) {
  const roving = useRoving();
  return (
    <Group
      value={{
        value,
        disabled,
        set(item, pressed) {
          const others = multiple ? value.filter((other) => other !== item) : [];
          onValueChange(pressed ? [...others, item as Value] : others);
        },
      }}
    >
      <div role="group" data-multiple={multiple ? '' : undefined} {...props} {...roving} />
    </Group>
  );
}

export function Toggle({
  value = '',
  pressed,
  onPressedChange,
  disabled,
  render,
  ...props
}: Omit<ComponentProps<'button'>, 'value'> & {
  value?: string;
  pressed?: boolean;
  onPressedChange?(pressed: boolean): void;
  render?: ReactElement;
}) {
  const group = useContext(Group);
  const on = group ? group.value.includes(value) : !!pressed;
  const off = disabled || group?.disabled;
  return renderControl(
    render,
    'button',
    mergeProps(
      {
        type: 'button',
        tabIndex: 0,
        ...(group && rovingItem),
        disabled: off,
        'aria-disabled': (group && off) || undefined,
        'aria-pressed': on,
        'data-pressed': on ? '' : undefined,
        'data-disabled': off ? '' : undefined,
        onClick() {
          onPressedChange?.(!on);
          group?.set(value, !on);
        },
      },
      props,
    ),
  );
}
