import { useState, type ReactNode } from 'react';
import { Popover } from '@base-ui/react/popover';

export function StatementValue({
  text,
  label,
  children,
}: {
  text: ReactNode;
  label: string;
  children(close: () => void): ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className="statement-value">{text}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="statement-pop-positioner" align="start" sideOffset={8}>
          <Popover.Popup className="statement-pop" aria-label={label}>
            {children(() => setOpen(false))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
