import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type InputHTMLAttributes,
} from 'react';
import { EyeIcon, EyeSlashIcon } from './core-icons';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { clsx as cn } from 'clsx';
import type { Size } from './controls';
import { Tooltip } from './tooltip';

export const PasswordInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { revealLabel?: string; size?: Size }
>(({ className, disabled, revealLabel, size, ...props }, ref) => {
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  const label = revealLabel ?? (props.name === 'password' ? 'password' : 'value');
  useEffect(() => {
    const hide = () => setVisible(false);
    const form = input.current?.form;
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    form?.addEventListener('reset', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      form?.removeEventListener('reset', hide);
    };
  }, []);
  useEffect(() => {
    if (disabled) setVisible(false);
  }, [disabled]);
  return (
    <span className="password-input" data-size={size}>
      <InputPrimitive
        {...props}
        ref={input}
        className={cn('input', className)}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        data-secret-input
        data-analytics-private
      />
      <Tooltip content={`${visible ? 'Hide' : 'Show'} ${label}`}>
        <button
          type="button"
          data-size="sm"
          className="button button-ghost button-square password-input-toggle"
          disabled={disabled}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label}`}
          aria-pressed={visible}
          onClick={(event) => {
            event.preventDefault();
            setVisible((current) => !current);
          }}
        >
          {visible ? <EyeSlashIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
        </button>
      </Tooltip>
    </span>
  );
});
PasswordInput.displayName = 'PasswordInput';
