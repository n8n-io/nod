import { useId, type ReactElement, type ReactNode } from 'react';
import type { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { popups } from './popup';
import './tooltip.css';

const kit = popups(() => import('./tooltip-kit'));
const base = kit.define({
  tag: 'button',
  opens: 'hover',
  idle: (_, root) => ({ 'data-base-ui-tooltip-trigger': root.disabled ? undefined : '' }),
});

export const TooltipParts = {
  ...base,
  Positioner: kit.part('Positioner'),
  Popup: kit.part('Popup'),
} as unknown as Pick<
  typeof TooltipPrimitive,
  'Root' | 'Trigger' | 'Portal' | 'Positioner' | 'Popup'
>;
const { Root, Trigger, Portal, Positioner, Popup } = TooltipParts;

interface TooltipContent {
  content?: string;
  detail?: string;
  shortcut?: string;
  side?: TooltipPrimitive.Positioner.Props['side'];
}

export interface TooltipProps extends TooltipContent {
  delay?: number;
  closeDelay?: number;
  disabled?: boolean;
  children: ReactElement;
}

export function Tooltip({
  delay = 500,
  closeDelay,
  disabled = false,
  children,
  ...popup
}: TooltipProps) {
  const id = useId();
  const off = disabled || !popup.content;
  return (
    <Root disabled={off}>
      <Trigger
        delay={delay}
        closeDelay={closeDelay}
        aria-describedby={off ? undefined : id}
        render={children}
      />
      <Portal>{popup.content && <TooltipPopup id={id} {...popup} />}</Portal>
    </Root>
  );
}

export function TooltipGroup({ children }: { children: ReactNode }) {
  return (
    <Root>
      {children}
      <base.Portal>
        {(payload: { id: string; content: string }) => <TooltipPopup {...payload} />}
      </base.Portal>
    </Root>
  );
}

export function TooltipTrigger({ content, children }: { content: string; children: ReactElement }) {
  const id = useId();
  return <Trigger delay={500} payload={{ id, content }} aria-describedby={id} render={children} />;
}

function TooltipPopup({ id, content, detail, shortcut, side }: TooltipContent & { id: string }) {
  return (
    <Positioner side={side} sideOffset={8} collisionPadding={8}>
      <Popup
        id={id}
        role="tooltip"
        className={detail === undefined ? 'tooltip-surface tooltip' : 'tooltip tooltip-card'}
        data-analytics-private
      >
        <span className="tooltip-label">{content}</span>
        {detail && <span className="tooltip-detail">{detail}</span>}
        {shortcut && <kbd>{shortcut}</kbd>}
      </Popup>
    </Positioner>
  );
}
