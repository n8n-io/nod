import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps, ReactElement } from 'react';
import { Tooltip, type TooltipProps } from './tooltip';

export type Size = 'sm' | 'md' | 'lg';

export const buttonVariants = cva('button', {
  variants: {
    variant: {
      default: 'button-primary',
      secondary: 'button-secondary',
      ghost: 'button-ghost',
      outline: 'button-outline',
      destructive: 'button-destructive',
    },
    square: { true: 'button-square' },
  },
  defaultVariants: { variant: 'default' },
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
    title,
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

export function Button(options: ComponentProps<'button'> & ButtonStyle) {
  const { props, title, withTooltip } = split(options);
  const control = <ButtonPrimitive {...props} />;
  return withTooltip(
    props.disabled && title ? (
      <span className="tooltip-disabled-trigger" tabIndex={0}>
        {control}
      </span>
    ) : (
      control
    ),
  );
}

export function ButtonLink(options: ComponentProps<'a'> & ButtonStyle) {
  const {
    props: { children, ...props },
    withTooltip,
  } = split(options);
  return withTooltip(<a {...props}>{children}</a>);
}
