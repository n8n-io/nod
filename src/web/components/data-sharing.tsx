import { useId, useRef, useState } from 'react';
import { Dialog } from '../ui/dialog';
import { OnDemand } from './on-demand';

const loadDetails = () => import('./data-sharing-details');

export function DataSharing({
  usage,
  traces,
  className,
}: {
  usage?: boolean;
  traces?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(true)}
      >
        How Nod uses your data
      </button>
      <OnDemand load={loadDetails} open={open} onDismiss={() => setOpen(false)}>
        {({ DataSharingDetails }) => (
          <Dialog open={open} onOpenChange={setOpen}>
            <DataSharingDetails id={id} usage={usage} traces={traces} finalFocus={trigger} />
          </Dialog>
        )}
      </OnDemand>
    </>
  );
}
