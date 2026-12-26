import { cloneElement, useId, type ReactElement, type ReactNode } from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import './tooltip.css';

const collisionAvoidance = { fallbackAxisSide: 'none' } as const;

export interface TooltipProps {
  content?: string;
  detail?: string;
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  delay?: number;
  disabled?: boolean;
  children: ReactElement;
}

interface TooltipPayload {
  id: string;
  content: string;
}

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delay={500} timeout={0}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function TooltipGroup({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Root<TooltipPayload>>
      {({ payload }) => (
        <>
          {children}
          {payload && <TooltipPopup {...payload} />}
        </>
      )}
    </TooltipPrimitive.Root>
  );
}

export function TooltipTrigger({ content, children }: { content: string; children: ReactElement }) {
  const id = useId();
  return (
    <TooltipPrimitive.Trigger payload={{ id, content }} aria-describedby={id} render={children} />
  );
}

export function Tooltip({
  content,
  detail,
  shortcut,
  side,
  delay,
  disabled = false,
  children,
}: TooltipProps) {
  const id = useId();
  const off = disabled || !content;
  const child = children as ReactElement<{ title?: string; 'aria-describedby'?: string }>;
  const description = [child.props['aria-describedby'], off ? undefined : id]
    .filter(Boolean)
    .join(' ');
  return (
    <TooltipPrimitive.Root disabled={off}>
      <TooltipPrimitive.Trigger
        delay={delay}
        render={cloneElement(child, {
          title: undefined,
          'aria-describedby': description || undefined,
        })}
      />
      {content && (
        <TooltipPopup id={id} content={content} detail={detail} shortcut={shortcut} side={side} />
      )}
    </TooltipPrimitive.Root>
  );
}

function TooltipPopup({
  id,
  content,
  detail,
  shortcut,
  side = 'top',
}: Omit<TooltipProps, 'children'> & { id: string }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        className="tooltip-positioner"
        side={side}
        sideOffset={8}
        collisionPadding={8}
        collisionAvoidance={collisionAvoidance}
      >
        <TooltipPrimitive.Popup
          id={id}
          role="tooltip"
          className={detail === undefined ? 'tooltip-surface tooltip' : 'tooltip tooltip-card'}
          data-analytics-private
        >
          {detail === undefined ? (
            <span className="tooltip-label">{content}</span>
          ) : (
            <>
              <strong className="tooltip-card-title">{content}</strong>
              {detail && <span className="tooltip-card-detail">{detail}</span>}
            </>
          )}
          {shortcut && <kbd>{shortcut}</kbd>}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}
