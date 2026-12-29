import type { ComponentProps, ReactElement, Ref } from 'react';
import { mergeProps, mergeRefs, renderControl } from './props';
import { rovingItem, useRoving } from './roving';

export function Toolbar({ ref, ...props }: ComponentProps<'div'>) {
  const roving = useRoving(false);
  return (
    <div
      role="toolbar"
      aria-orientation="horizontal"
      {...props}
      {...roving}
      ref={mergeRefs(roving.ref, ref)}
    />
  );
}

export function ToolbarButton({
  render,
  ...props
}: ComponentProps<'button'> & { render?: ReactElement; ref?: Ref<HTMLButtonElement> }) {
  return renderControl(render, 'button', mergeProps({ type: 'button', ...rovingItem }, props));
}

export function ToolbarSeparator(props: ComponentProps<'div'>) {
  return <div role="separator" aria-orientation="vertical" {...props} />;
}
