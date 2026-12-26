import { Popover } from '@base-ui/react/popover';
import { useClosingRoot } from '../lib/closing-root';

export function PopoverRoot({ onOpenChange, ...props }: Popover.Root.Props) {
  return <Popover.Root {...props} {...useClosingRoot(props.open, onOpenChange)} />;
}

const popoverCollisionAvoidance = { fallbackAxisSide: 'none' } as const;

export function PopoverPositioner(props: Popover.Positioner.Props) {
  return (
    <Popover.Positioner
      collisionPadding={0}
      collisionAvoidance={popoverCollisionAvoidance}
      {...props}
    />
  );
}
