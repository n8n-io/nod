import {
  createContext,
  useContext,
  useId,
  useState,
  type ComponentProps,
  type ReactElement,
} from 'react';
import { mergeProps, renderControl } from './props';

const Context = createContext<{ open: boolean; id: string; toggle(): void } | null>(null);
type Part<Tag extends 'div' | 'button'> = ComponentProps<Tag> & { render?: ReactElement };

export function Collapsible({
  render,
  open: controlled,
  onOpenChange,
  ...props
}: Part<'div'> & { open?: boolean; onOpenChange?(open: boolean): void }) {
  const id = useId();
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  return (
    <Context
      value={{
        open,
        id,
        toggle() {
          setOwn(!open);
          onOpenChange?.(!open);
        },
      }}
    >
      {renderControl(render, 'div', props)}
    </Context>
  );
}

export function CollapsibleTrigger({ render, ...props }: Part<'button'>) {
  const { open, id, toggle } = useContext(Context)!;
  return renderControl(
    render,
    'button',
    mergeProps(
      {
        type: 'button',
        tabIndex: 0,
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        onClick: toggle,
      },
      props,
    ),
  );
}

export function CollapsiblePanel(props: ComponentProps<'div'>) {
  const { open, id } = useContext(Context)!;
  return open && <div id={id} {...props} />;
}
