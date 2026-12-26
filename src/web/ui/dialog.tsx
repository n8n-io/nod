import * as React from 'react';
import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { clsx as cn } from 'clsx';
import { buttonVariants } from './button';
import { XIcon } from './core-icons';
import { useClosingRoot } from '../lib/closing-root';
import './dialog.css';

export function Dialog({ onOpenChange, ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root {...props} {...useClosingRoot(props.open, onOpenChange)} />;
}

export function AlertDialog({ onOpenChange, ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root {...props} {...useClosingRoot(props.open, onOpenChange)} />;
}

export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export const DialogClose = DialogPrimitive.Close;

function focusableFields(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('*')].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled, input[type="hidden"]') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden',
  );
}

function focusField(element: HTMLElement | undefined) {
  element?.focus({ preventScroll: true });
  if (element instanceof HTMLInputElement) element.select();
}

export function focusFirstField(container: HTMLElement | null) {
  if (!container) return true;
  if (container.contains(document.activeElement)) return false;
  const field = focusableFields(container).find((element) => element.tagName !== 'A');
  if (!field) return container;
  focusField(field);
  return false;
}

export function keepFocusInside(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
  const fields = focusableFields(event.currentTarget);
  const edge = (event.shiftKey ? fields[0] : fields.at(-1)) ?? event.currentTarget;
  if (document.activeElement !== edge) return;
  event.preventDefault();
  focusField(event.shiftKey ? fields.at(-1) : fields[0]);
}

export function DialogContent({
  className,
  children,
  initialFocus,
  ...props
}: Omit<DialogPrimitive.Popup.Props, 'className' | 'ref'> & { className?: string }) {
  const popup = React.useRef<HTMLDivElement>(null);
  const keepFocus = React.useCallback((element: HTMLDivElement | null) => {
    popup.current = element;
    if (!element) return;
    const lost = (event: FocusEvent) => {
      const target = event.target as Element;
      queueMicrotask(() => {
        if (
          document.activeElement === document.body &&
          element.isConnected &&
          (!target.isConnected || !target.getClientRects().length)
        )
          element.focus({ preventScroll: true });
      });
    };
    element.addEventListener('focusout', lost, true);
    return () => element.removeEventListener('focusout', lost, true);
  }, []);
  return (
    <DialogPrimitive.Portal className="dialog-portal">
      <DialogPrimitive.Backdrop className="dialog-overlay" forceRender />
      <DialogPrimitive.Popup
        ref={keepFocus}
        className={cn('dialog-content', className)}
        initialFocus={(type) => {
          const target =
            typeof initialFocus === 'function'
              ? initialFocus(type)
              : typeof initialFocus === 'object'
                ? initialFocus.current
                : (initialFocus ?? true);
          return target === true || target === null ? focusFirstField(popup.current) : target;
        }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className={buttonVariants({ variant: 'ghost', square: true, className: 'dialog-close' })}
          aria-label="Close"
        >
          <XIcon />
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}
