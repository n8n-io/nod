import type { ComponentProps } from 'react';
import { clsx as cn } from 'clsx';
import type { Size } from './button';
import { useTextField } from './field';
import { PasswordInput } from './password-input';

type InputProps = Omit<ComponentProps<'input'>, 'size'> & { size?: Size; variant?: 'ghost' };

export function Input(props: InputProps) {
  const { variant, ...rest } = props;
  return props.type === 'password' ? <PasswordInput {...rest} /> : <TextInput {...props} />;
}

function TextInput({ className, size, variant, ...props }: InputProps) {
  return (
    <input
      {...useTextField(props as Parameters<typeof useTextField>[0])}
      data-size={size}
      data-variant={variant}
      className={cn('input', className)}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      {...useTextField(props as Parameters<typeof useTextField>[0])}
      className={cn('input', className)}
    />
  );
}
