import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps, KeyboardEvent, ReactElement, SyntheticEvent } from 'react';
import type { PreventableEvent } from './props';
import { Tooltip, type TooltipProps } from './tooltip';

export type Size = 'sm' | 'md' | 'lg';

export const buttonVariants = cva('button', {
  variants: {
    variant: {
      brand: 'button-brand',
      primary: 'button-primary',
      secondary: 'button-secondary',
      ghost: 'button-ghost',
      destructive: 'button-destructive',
    },
    square: { true: 'button-square' },
  },
  defaultVariants: { variant: 'primary' },
});

interface ButtonStyle extends VariantProps<typeof buttonVariants> {
  size?: Size;
  shortcut?: string;
  tooltipSide?: TooltipProps['side'];
  tooltipDelay?: number;
}

function split<Props extends ButtonStyle & { className?: string; title?: string }>(options: Props) {
  const { className, variant, size, square, title, shortcut, tooltipSide, tooltipDelay, ...props } =
    options;
  return {
    props: {
      ...props,
      ...(size && { 'data-size': size }),
      className: buttonVariants({ variant, square, className }),
    },
    withTooltip: (control: ReactElement) =>
      'title' in options ? (
        <Tooltip content={title} shortcut={shortcut} side={tooltipSide} delay={tooltipDelay}>
          {control}
        </Tooltip>
      ) : (
        control
      ),
  };
}

const ignore = (event: PreventableEvent) => event.preventBaseUIHandler?.();
const block = (event: SyntheticEvent) => {
  event.preventDefault();
  ignore(event);
};
const focusableDisabled = {
  'aria-disabled': true,
  onClick: block,
  onPointerDown: block,
  onMouseDown: ignore,
  onKeyUp: ignore,
  onKeyDown: (event: KeyboardEvent) => (event.key === 'Tab' ? ignore : block)(event),
};

export function Button(
  options: ComponentProps<'button'> & ButtonStyle & { focusableWhenDisabled?: boolean },
) {
  const {
    props: { disabled, focusableWhenDisabled = !!options.title, ...props },
    withTooltip,
  } = split(options);
  return withTooltip(
    <button
      type="button"
      tabIndex={0}
      {...props}
      {...(disabled && { 'data-disabled': '' })}
      {...(disabled && focusableWhenDisabled ? focusableDisabled : { disabled })}
    />,
  );
}

export function ButtonLink(options: ComponentProps<'a'> & ButtonStyle) {
  const {
    props: { children, ...props },
    withTooltip,
  } = split(options);
  return withTooltip(<a {...props}>{children}</a>);
}
