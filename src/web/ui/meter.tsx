import type { ComponentProps, CSSProperties, ReactElement } from 'react';
import { renderControl } from './props';

const spoken: CSSProperties = {
  clipPath: 'inset(50%)',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  border: 0,
  padding: 0,
  width: 1,
  height: 1,
  position: 'fixed',
  margin: 0,
  top: -1,
  left: 0,
};

type RangeProps = Omit<ComponentProps<'div'>, 'role'> & {
  value: number | null;
  valueText?: string;
  render?: ReactElement;
};

function range(role: string, { value, valueText, render, children, ...props }: RangeProps) {
  return renderControl(render, 'div', {
    role,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': value ?? undefined,
    'aria-valuetext':
      valueText ??
      (value === null
        ? 'indeterminate progress'
        : new Intl.NumberFormat(undefined, { style: 'percent' }).format(value / 100)),
    children: (
      <>
        {children}
        <span role="presentation" style={spoken}>
          x
        </span>
      </>
    ),
    ...props,
  });
}

export const Meter = (props: RangeProps) => range('meter', props);
export const Progress = (props: RangeProps) => range('progressbar', props);
