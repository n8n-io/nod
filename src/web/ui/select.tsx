import { useRef, useState, type ReactNode } from 'react';
import type { Select as SelectPrimitive } from '@base-ui/react/select';
import { clsx as cn } from 'clsx';
import { CheckIcon, CaretDownIcon, MagnifyingGlassIcon, XIcon } from './common-icons';
import { Button, type Size } from './button';
import { useField } from './field';
import { popups } from './popup';
import { hiddenInput, showInvalid } from './props';
import { Tooltip } from './tooltip';
import './select.css';

const kit = popups(() => import('./select-kit'));
const parts = {
  ...kit.define({
    tag: 'button',
    arrows: true,
    idle: (_, root) => ({
      type: 'button',
      tabIndex: root.disabled ? -1 : 0,
      role: 'combobox',
      'aria-expanded': false,
      'aria-haspopup': root.filter ? 'dialog' : 'listbox',
      disabled: root.disabled,
      'data-disabled': root.disabled ? '' : undefined,
      'aria-readonly': root.readOnly || undefined,
    }),
    placeholder: (root) => (
      <input
        type={root.required || root.inputRef ? undefined : 'hidden'}
        aria-hidden
        tabIndex={-1}
        name={root.name as string | undefined}
        style={
          root.name
            ? { ...hiddenInput, position: 'absolute', top: undefined, left: undefined }
            : hiddenInput
        }
        required={!!root.required}
        disabled={!!root.disabled}
        value={root.multiple ? '' : ((root.value as string | null) ?? '')}
        onChange={() => {}}
        onInvalid={showInvalid}
        onFocus={({ currentTarget }) =>
          (currentTarget.previousElementSibling as HTMLElement).focus()
        }
      />
    ),
  }),
  Positioner: kit.part('Positioner'),
  Popup: kit.part('Popup'),
  Input: kit.part('Input'),
  Clear: kit.part('Clear'),
  Empty: kit.part('Empty'),
  List: kit.part('List'),
  Item: kit.part('Item'),
  ItemText: kit.part('ItemText'),
  ItemIndicator: kit.part('ItemIndicator'),
} as unknown as Omit<typeof SelectPrimitive, 'Root'> & {
  Root<Value>(props: SelectPrimitive.Root.Props<Value, boolean> & { filter?: string }): ReactNode;
};

export interface SelectOption<Value extends string = string> {
  value: Value;
  label: string;
  keywords?: string;
}

type SelectProps<Value extends string> = Omit<
  SelectPrimitive.Root.Props<Value>,
  'items' | 'value' | 'defaultValue' | 'onValueChange' | 'multiple' | 'children'
> & {
  options: readonly SelectOption<Value>[];
  filter?: string;
  icon?: ReactNode;
  placeholder?: string;
  className?: string;
  size?: Size;
  plain?: boolean;
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
} & (
    | { multiple?: false; value: Value | ''; onValueChange(value: NoInfer<Value>): void }
    | { multiple: true; value: Value[]; onValueChange(value: NoInfer<Value>[]): void }
  );

export default function Select<Value extends string>({
  options,
  filter,
  icon,
  multiple,
  value,
  onValueChange,
  placeholder,
  className,
  size,
  plain,
  title,
  'aria-label': ariaLabel,
  'aria-labelledby': labelledBy,
  onOpenChange,
  ...props
}: SelectProps<Value>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [align, setAlign] = useState<'start' | 'end'>('start');
  const { id, 'aria-describedby': describedBy } = useField({});
  const search = `Search ${filter}`;
  const known = value || options.some((option) => option.value === '');
  const selectedLabel = options.find((option) => option.value === value)?.label;
  const count = multiple ? value.length : 0;
  return (
    <parts.Root<Value>
      {...props}
      filter={filter}
      inputRef={id ? input : undefined}
      items={options}
      onOpenChange={(open, details) => {
        if (open && trigger.current) {
          const { left, right } = trigger.current.getBoundingClientRect();
          setAlign(left + right > window.innerWidth ? 'end' : 'start');
        }
        onOpenChange?.(open, details);
      }}
      multiple={multiple}
      value={known ? (value as Value) : null}
      onValueChange={(next) => {
        if (next !== null) (onValueChange as (value: Value | Value[]) => void)(next);
      }}
    >
      <Tooltip content={title ?? selectedLabel}>
        <parts.Trigger
          ref={trigger}
          data-size={size}
          className={cn(
            'select-trigger',
            !plain && 'input',
            multiple && 'select-multiple',
            className,
          )}
          aria-label={ariaLabel && count > 0 ? `${ariaLabel} (${count})` : ariaLabel}
          id={id}
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
        >
          {icon}
          {multiple ? (
            <>
              <span>{placeholder}</span>
              {count > 0 && <span className="select-count">{count}</span>}
            </>
          ) : (
            <span>{selectedLabel ?? (value || placeholder)}</span>
          )}
          <CaretDownIcon size="xs" />
        </parts.Trigger>
      </Tooltip>
      <parts.Portal>
        <parts.Positioner
          alignItemWithTrigger={false}
          align={align}
          sideOffset={6}
          collisionPadding={12}
        >
          <parts.Popup data-size={size} className="menu select-popup">
            {filter && (
              <>
                <div className="select-filter">
                  <MagnifyingGlassIcon size="sm" />
                  <parts.Input aria-label={search} placeholder={search} />
                  <parts.Clear render={<Button variant="ghost" square size="sm" />}>
                    <XIcon size="sm" />
                  </parts.Clear>
                </div>
                <parts.Empty className="select-empty">No {filter} found.</parts.Empty>
              </>
            )}
            <parts.List className="select-list">
              {options.map(({ value, label, keywords }) => (
                <parts.Item
                  key={value}
                  value={value}
                  label={keywords ? `${label} ${keywords}` : label}
                  className="menu-item select-item"
                >
                  <parts.ItemText>{label}</parts.ItemText>
                  <parts.ItemIndicator className="select-check">
                    <CheckIcon size="sm" />
                  </parts.ItemIndicator>
                </parts.Item>
              ))}
            </parts.List>
          </parts.Popup>
        </parts.Positioner>
      </parts.Portal>
    </parts.Root>
  );
}
