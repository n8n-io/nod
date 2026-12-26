import * as React from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { clsx as cn } from 'clsx';
import type { Size } from './button';
import { FieldContext, fieldAria } from './field';
import { PasswordInput } from './password-input';

export const Input = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: Size }
>(({ className, size, ...props }, ref) => {
  const { label, hintId } = React.useContext(FieldContext);
  const aria = fieldAria(props, hintId);
  return props.type === 'password' ? (
    <PasswordInput
      ref={ref}
      className={className}
      size={size}
      {...props}
      {...aria}
      revealLabel={label}
    />
  ) : (
    <InputPrimitive
      ref={ref}
      data-size={size}
      className={cn('input', className)}
      {...props}
      {...aria}
    />
  );
});
Input.displayName = 'Input';
