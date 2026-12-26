import type { ReactNode } from 'react';
import type { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group';
import { clsx as cn } from 'clsx';
import { Button, type Size } from './button';
import { Toggle, ToggleGroup } from './toggle-group';
import './segmented-control.css';

export function SegmentedControl<Value extends string>({
  value,
  options,
  onValueChange,
  size,
  iconOnly = false,
  className,
  ...props
}: Omit<
  ToggleGroupPrimitive.Props<Value>,
  'value' | 'defaultValue' | 'onValueChange' | 'multiple' | 'children' | 'className' | 'render'
> & {
  value: Value | null;
  options: readonly { value: Value; label: string; icon?: ReactNode }[];
  onValueChange(value: NoInfer<Value>): void;
  size?: Size;
  iconOnly?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup
      {...props}
      data-size={size}
      className={cn('segmented-control', className)}
      value={value === null ? [] : [value]}
      onValueChange={([next]) => {
        if (next) onValueChange(next);
      }}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          aria-label={iconOnly ? option.label : undefined}
          render={
            iconOnly ? (
              <Button variant="ghost" square title={option.label} />
            ) : (
              <Button variant="ghost" />
            )
          }
        >
          {option.icon}
          {!iconOnly && option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
