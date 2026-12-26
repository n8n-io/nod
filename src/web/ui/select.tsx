import * as React from 'react';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { clsx as cn } from 'clsx';
import { CheckIcon, CaretDownIcon } from './icons';
import type { Size } from './button';
import { useUnmountOnClose } from '../lib/unmount-on-close';
import { Tooltip } from './tooltip';
import './select.css';

const popoverCollisionAvoidance = { fallbackAxisSide: 'none' } as const;

export interface SelectOption<Value extends string = string> {
  value: Value;
  label: string;
}

export default function Select<Value extends string>({
  options,
  value,
  onValueChange,
  placeholder,
  className,
  size,
  plain = false,
  title,
  id,
  'aria-label': ariaLabel,
  ...props
}: Omit<
  SelectPrimitive.Root.Props<Value>,
  'items' | 'value' | 'onValueChange' | 'multiple' | 'children' | 'open' | 'onOpenChange'
> & {
  options: readonly SelectOption<Value>[];
  value: Value | '';
  onValueChange(value: NoInfer<Value>): void;
  placeholder?: string;
  className?: string;
  size?: Size;
  plain?: boolean;
  title?: string;
  'aria-label'?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const actions = useUnmountOnClose(open);
  return (
    <SelectPrimitive.Root
      {...props}
      items={options}
      value={value === '' ? null : value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) actions.current?.unmount();
      }}
      actionsRef={actions}
    >
      <Tooltip content={title}>
        <SelectPrimitive.Trigger
          data-size={size}
          className={cn('select-trigger', !plain && 'input', className)}
          id={id}
          aria-label={ariaLabel}
        >
          <SelectPrimitive.Value placeholder={placeholder} />
          <CaretDownIcon size="xs" aria-hidden="true" />
        </SelectPrimitive.Trigger>
      </Tooltip>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          className="action-menu-positioner"
          alignItemWithTrigger={false}
          align="start"
          sideOffset={6}
          collisionPadding={12}
          collisionAvoidance={popoverCollisionAvoidance}
        >
          <SelectPrimitive.Popup className="menu action-menu-surface select-popup">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                className="menu-item action-menu-item select-option"
              >
                <SelectPrimitive.ItemText className="select-option-label">
                  {option.label}
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="select-option-check">
                  <CheckIcon aria-hidden="true" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
