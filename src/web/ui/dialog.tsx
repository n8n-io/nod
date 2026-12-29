import type { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog';
import type { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { clsx as cn } from 'clsx';
import { useRef, type ComponentProps, type RefObject } from 'react';
import { Button } from './button';
import { XIcon } from './core-icons';
import { popups } from './popup';
import './dialog.css';

const kit = popups(() => import('./dialog-kit'));
let touched = false;
for (const type of ['pointerdown', 'keydown'])
  globalThis.window?.addEventListener(
    type,
    (event) => {
      touched = (event as PointerEvent).pointerType === 'touch';
    },
    true,
  );
const trigger = {
  tag: 'button',
  idle: () => ({
    type: 'button',
    tabIndex: 0,
    'data-base-ui-click-trigger': '',
    'aria-haspopup': 'dialog',
    'aria-expanded': false,
  }),
};
const parts = {
  ...kit.define(trigger),
  Backdrop: kit.part('Backdrop'),
  Popup: kit.part('Popup'),
  Title: kit.part('Title'),
  Description: kit.part('Description'),
  Close: kit.part('Close'),
} as unknown as Pick<
  typeof DialogPrimitive,
  'Root' | 'Trigger' | 'Portal' | 'Backdrop' | 'Popup' | 'Title' | 'Description' | 'Close'
>;
const alert = kit.define({
  ...trigger,
  names: { Root: 'AlertRoot', Trigger: 'AlertTrigger', createHandle: 'createAlertHandle' },
}) as unknown as Pick<typeof AlertDialogPrimitive, 'Root' | 'Trigger'>;

export const loadDialog = () => kit.load().catch(() => {});
export const useDialogReady = kit.useReady;
export const Dialog = parts.Root;
export const DialogTrigger = parts.Trigger;
export const DialogTitle = parts.Title;
export const DialogDescription = parts.Description;
export const DialogClose = parts.Close;
export const AlertDialog = alert.Root;
export const AlertDialogTrigger = alert.Trigger;

export function DialogContent({
  className,
  children,
  closeButton = true,
  bare = false,
  opener,
  ...props
}: Omit<DialogPrimitive.Popup.Props, 'className'> & {
  className?: string;
  closeButton?: boolean;
  bare?: boolean;
  opener?: RefObject<HTMLElement | null>;
}) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <parts.Portal className="dialog-portal">
      <parts.Backdrop className="dialog-overlay" forceRender />
      <parts.Popup
        {...(opener && {
          ref: popup,
          finalFocus: opener,
          initialFocus: () => (touched ? popup.current : true),
        })}
        {...props}
        className={cn('dialog-content', bare && 'dialog-bare', className)}
      >
        {children}
        {closeButton && (
          <parts.Close
            render={<Button variant="ghost" square className="dialog-close" aria-label="Close" />}
          >
            <XIcon />
          </parts.Close>
        )}
      </parts.Popup>
    </parts.Portal>
  );
}

export function DialogActions({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('dialog-actions', className)} />;
}
