import type { ComponentProps, Ref } from 'react';
import { clsx as cn } from 'clsx';
import { Button } from './button';
import { MagnifyingGlassIcon, XIcon } from './common-icons';
import { Input } from './input';

export function SearchField({
  className,
  inputRef,
  onClear,
  clearLabel = 'Clear search',
  ...props
}: ComponentProps<typeof Input> & {
  inputRef?: Ref<HTMLInputElement>;
  onClear?: () => void;
  clearLabel?: string;
}) {
  return (
    <div className={cn('search-field', className)}>
      <MagnifyingGlassIcon size="nav" aria-hidden="true" />
      <Input ref={inputRef} {...props} />
      {onClear && props.value ? (
        <Button
          type="button"
          variant="ghost"
          square
          size="sm"
          aria-label={clearLabel}
          onClick={onClear}
        >
          <XIcon aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
