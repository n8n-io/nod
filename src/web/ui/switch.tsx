import type { ComponentProps } from 'react';
import { clsx as cn } from 'clsx';
import { hiddenInput } from './props';
import './switch.css';

export function Switch({
  className,
  checked,
  disabled,
  readOnly,
  onCheckedChange,
  ...props
}: Omit<ComponentProps<'button'>, 'onClick'> & {
  checked: boolean;
  readOnly?: boolean;
  onCheckedChange(checked: boolean): void;
}) {
  return (
    <>
      <button
        type="button"
        role="switch"
        tabIndex={0}
        aria-checked={checked}
        aria-readonly={readOnly || undefined}
        {...props}
        disabled={disabled}
        data-checked={checked ? '' : undefined}
        data-disabled={disabled ? '' : undefined}
        className={cn('switch', className)}
        onClick={(event) => {
          event.preventDefault();
          if (!readOnly) onCheckedChange(!checked);
        }}
      >
        <span />
      </button>
      <input
        type="checkbox"
        aria-hidden
        tabIndex={-1}
        checked={checked}
        disabled={disabled}
        onChange={() => {}}
        style={hiddenInput}
      />
    </>
  );
}
