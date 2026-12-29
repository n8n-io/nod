import { useId, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { clsx as cn } from 'clsx';
import { CheckIcon } from './common-icons';
import { hiddenInput, showInvalid } from './props';
import './checkbox.css';

export function Checkbox({
  className,
  checked: controlled,
  name,
  disabled,
  required,
  onCheckedChange,
  ...props
}: Omit<ComponentProps<'span'>, 'onClick' | 'onKeyDown' | 'onKeyUp'> & {
  checked?: boolean;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  onCheckedChange?(checked: boolean): void;
}) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [own, setOwn] = useState(false);
  const [label, setLabel] = useState<string>();
  const checked = controlled ?? own;
  useLayoutEffect(() => {
    const element = input.current?.labels?.[0];
    if (element) element.id ||= id;
    setLabel(element?.id);
  });
  return (
    <>
      <span
        role="checkbox"
        tabIndex={disabled ? -1 : 0}
        aria-checked={checked}
        aria-disabled={disabled}
        aria-required={required || undefined}
        aria-labelledby={props['aria-label'] ? undefined : label}
        {...props}
        ref={box}
        data-checked={checked ? '' : undefined}
        data-disabled={disabled ? '' : undefined}
        className={cn('checkbox', className)}
        onClick={(event) => {
          event.preventDefault();
          input.current?.click();
        }}
        onKeyDown={(event) => {
          if (event.key !== ' ' && event.key !== 'Enter') return;
          event.preventDefault();
          if (event.key === ' ' || disabled) return;
          const submit = [...(input.current?.form?.elements ?? [])].find(
            (element) => (element as HTMLButtonElement).type === 'submit',
          );
          (submit as HTMLButtonElement | undefined)?.click();
        }}
        onKeyUp={(event) => {
          if (event.key === ' ') input.current?.click();
        }}
      >
        {checked && (
          <span>
            <CheckIcon size="xs" />
          </span>
        )}
      </span>
      <input
        ref={input}
        type="checkbox"
        aria-hidden
        tabIndex={-1}
        name={name}
        checked={checked}
        disabled={disabled}
        required={required}
        style={
          name
            ? { ...hiddenInput, width: 1, height: 1, margin: -1, position: 'absolute' }
            : hiddenInput
        }
        onChange={(event) => {
          setOwn(event.currentTarget.checked);
          onCheckedChange?.(event.currentTarget.checked);
        }}
        onClick={(event) => event.stopPropagation()}
        onFocus={() => box.current?.focus()}
        onInvalid={showInvalid}
      />
    </>
  );
}
