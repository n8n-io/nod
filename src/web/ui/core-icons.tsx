import { clsx as cn } from 'clsx';
import type { JSX, SVGProps } from 'react';
import { defaultIconWeight, iconSizes, type IconSize, type IconWeight } from './icon-scale';
import { arrowUpPath, closePath, eyeOffPath, eyePath, nodIconStrokes } from './nod-icons';

export * from './icon-scale';

export type IconProps = Pick<
  SVGProps<SVGSVGElement>,
  'aria-hidden' | 'aria-label' | 'className' | 'x' | 'y'
> & {
  size?: IconSize;
  weight?: IconWeight;
};

export type IconComponent = (props: IconProps) => JSX.Element;

type Drawing = SVGProps<SVGSVGElement> & { d: string };

function svgIcon(draw: (weight: IconWeight) => Drawing): IconComponent {
  return function Icon({ size = 'md', weight = defaultIconWeight, className, ...props }) {
    const { d, ...drawing } = draw(weight);
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden={props['aria-label'] ? undefined : true}
        {...props}
        className={cn('icon', className)}
        width={iconSizes[size]}
        height={iconSizes[size]}
        {...drawing}
      >
        <path d={d} />
      </svg>
    );
  };
}

export function nodIcon(path: string): IconComponent {
  return svgIcon((weight) => ({
    d: path,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: nodIconStrokes[weight],
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }));
}

export function phosphorIcon(paths: Record<IconWeight, string>): IconComponent {
  return svgIcon((weight) => ({
    d: paths[weight],
    viewBox: '0 0 256 256',
    fill: 'currentColor',
  }));
}

export const ArrowUpIcon = nodIcon(arrowUpPath);
export const EyeIcon = nodIcon(eyePath);
export const EyeSlashIcon = nodIcon(eyeOffPath);
export const XIcon = nodIcon(closePath);
