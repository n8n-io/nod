import { clsx as cn } from 'clsx';
import type { JSX, SVGProps } from 'react';
import { iconSizes, type IconSize } from './icon-scale';

export * from './icon-scale';

export type IconProps = Pick<
  SVGProps<SVGSVGElement>,
  'aria-hidden' | 'aria-label' | 'className' | 'x' | 'y'
> & {
  size?: IconSize;
};

export type IconComponent = (props: IconProps) => JSX.Element;

type Drawing = SVGProps<SVGSVGElement> & { d: string };

function svgIcon({ d, ...drawing }: Drawing): IconComponent {
  return function Icon({ size = 'md', className, ...props }) {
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
  return svgIcon({
    d: path,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.25,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  });
}

export function nodFillIcon(path: string): IconComponent {
  return svgIcon({ d: path, viewBox: '0 0 16 16', fill: 'currentColor' });
}

export function phosphorIcon(path: string): IconComponent {
  return svgIcon({ d: path, viewBox: '0 0 256 256', fill: 'currentColor' });
}

export const ArrowBendUpLeftIcon = nodIcon(
  'M5.91 2.83L2.06 6.68L5.91 10.53M2.06 6.68H10.31C12.92 6.68 13.94 7.7 13.94 10.31V12.62',
);
export const ArrowDownIcon = nodIcon('M8 1.95V14.05M3.05 9.1L8 14.05L12.95 9.1');
export const ArrowLeftIcon = nodIcon('M14.05 8H1.95M6.9 3.05L1.95 8L6.9 12.95');
export const ArrowUpIcon = nodIcon('M8 14.05V1.95M3.05 6.9L8 1.95L12.95 6.9');
export const ArrowUpRightIcon = nodIcon('M3.16 12.84L12.84 3.16M5.8 3.16H12.84V10.2');
export const BugIcon = nodIcon(
  'M8 3.5C10.85 3.5 12.39 5.93 12.39 9.76C12.39 13 10.74 15 8 15C5.26 15 3.61 13 3.61 9.76C3.61 5.93 5.15 3.5 8 3.5ZM10.56 4.38L11.62 1.31M12.13 7.25C13.53 6.87 14.47 6.11 14.47 4.71M12.39 9.76H15M11.43 13.31C13.26 13.5 14.47 13.94 14.47 14.69M5.44 4.38L4.38 1.31M3.87 7.25C2.47 6.87 1.53 6.11 1.53 4.71M3.61 9.76H1M4.57 13.31C2.74 13.5 1.53 13.94 1.53 14.69M3.87 7.25C6.07 8.02 9.93 8.02 12.13 7.25',
);
export const CheckIcon = nodIcon('M2.39 8.55L6.24 12.4L13.61 3.6');
export const CircleNotchIcon = nodIcon(
  'M8 1V4.05M12.95 3.05L10.8 5.2M15 8H11.95M12.95 12.95L10.8 10.8M8 15V11.95M3.05 12.95L5.2 10.8M1 8H4.05M3.05 3.05L5.2 5.2',
);
export const CopyIcon = nodIcon(
  'M4.71 4.82H7.98C10.22 4.82 11.18 5.78 11.18 8.02V11.29C11.18 13.54 10.22 14.5 7.98 14.5H4.71C2.46 14.5 1.5 13.54 1.5 11.29V8.02C1.5 5.78 2.46 4.82 4.71 4.82ZM5.13 1.68C5.9 1.56 6.67 1.5 7.67 1.5H9.77C13.2 1.5 14.5 2.8 14.5 6.23V8.33C14.5 9.33 14.44 10.1 14.32 10.87',
);
export const DotsThreeIcon = nodIcon(
  'M2.88 8a0.42 0.42 0 1 0 0.84 0a0.42 0.42 0 1 0 -0.84 0ZM3.3 8h.01M7.58 8a0.42 0.42 0 1 0 0.84 0a0.42 0.42 0 1 0 -0.84 0ZM8 8h.01M12.28 8a0.42 0.42 0 1 0 0.84 0a0.42 0.42 0 1 0 -0.84 0ZM12.7 8h.01',
);
export const FileTextIcon = nodIcon(
  'M9.13 1H5.86C3.5 1 2.5 1.96 2.5 4.26V11.72C2.5 14.03 3.5 15 5.86 15H10.14C12.5 15 13.5 14.03 13.5 11.72V5.25C13.5 3.83 13.18 3.44 12.45 2.73L11.72 2C11 1.3 10.59 1 9.13 1ZM9.13 1V3.06C9.13 4.7 9.69 5.25 11.38 5.25H13.5M5.88 8.54H10.12M5.88 11.72H8.23',
);
export const GearIcon = nodIcon(
  'M8 1C9.5 1 9.26 2.23 10.23 2.62C11.19 3.03 11.91 2 12.95 3.05C14 4.09 12.97 4.81 13.38 5.77C13.77 6.74 15 6.5 15 8C15 9.5 13.77 9.26 13.38 10.23C12.97 11.19 14 11.91 12.95 12.95C11.91 14 11.19 12.97 10.23 13.38C9.26 13.77 9.5 15 8 15C6.5 15 6.74 13.77 5.77 13.38C4.81 12.97 4.09 14 3.05 12.95C2 11.91 3.03 11.19 2.62 10.23C2.23 9.26 1 9.5 1 8C1 6.5 2.23 6.74 2.62 5.77C3.03 4.81 2 4.09 3.05 3.05C4.09 2 4.81 3.03 5.77 2.62C6.74 2.23 6.5 1 8 1ZM5.7 8a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0 -4.6 0Z',
);
export const MagnifyingGlassIcon = nodIcon(
  'M1 6.63a5.63 5.63 0 1 0 11.26 0a5.63 5.63 0 1 0 -11.26 0ZM10.74 10.74L14.86 14.86',
);
export const MicrophoneIcon = nodIcon(
  'M8 1C9.67 1 10.5 1.89 10.5 3.61V6.39C10.5 8.11 9.67 9 8 9C6.33 9 5.5 8.11 5.5 6.39V3.61C5.5 1.89 6.33 1 8 1ZM2.5 7.5C2.5 10.35 4.59 12 8 12C11.41 12 13.5 10.35 13.5 7.5M8 12V15',
);
export const PaperPlaneTiltIcon = nodIcon(
  'M13.43 1.25C9.87 2.24 6.03 3.56 2.57 5.09C1.09 5.75 1.14 7.45 2.57 7.95L5.64 9.04C6.3 9.26 6.74 9.7 6.96 10.36L8.05 13.43C8.55 14.86 10.25 14.91 10.91 13.43C12.44 9.97 13.76 6.13 14.75 2.57C14.97 1.75 14.25 1.03 13.43 1.25ZM6.5 9.5L9.65 6.35',
);
export const PaperclipIcon = nodIcon(
  'M6.5 5.5V10.3C6.5 11.4 7 12 8 12C9 12 9.5 11.4 9.5 10.3V4C9.5 2.2 8.3 1 6.5 1C4.7 1 3.5 2.2 3.5 4V10.5C3.5 13.2 5.3 15 8 15C10.7 15 12.5 13.2 12.5 10.5V5',
);
export const PathIcon = nodIcon(
  'M1 12.83a2.17 2.17 0 1 0 4.34 0a2.17 2.17 0 1 0 -4.34 0ZM10.66 3.17a2.17 2.17 0 1 0 4.34 0a2.17 2.17 0 1 0 -4.34 0ZM5.34 12.83H10.63C12.61 12.83 13.38 12.06 13.38 10.41C13.38 8.77 12.61 8 10.63 8H5.37C3.39 8 2.62 7.23 2.62 5.59C2.62 3.94 3.39 3.17 5.37 3.17H10.66',
);
export const PlusIcon = nodIcon('M8 2.5V13.5M2.5 8H13.5');
export const SmileyIcon = nodIcon(
  'M1 8a7 7 0 1 0 14 0a7 7 0 1 0 -14 0ZM5.26 5.81V6.68M10.74 5.81V6.68M5.15 10.08C5.81 10.96 6.79 11.42 8 11.42C9.21 11.42 10.19 10.96 10.85 10.08',
);
export const SquaresFourIcon = nodIcon(
  'M3.6 1.5H4.4C5.87 1.5 6.5 2.13 6.5 3.6V4.4C6.5 5.87 5.87 6.5 4.4 6.5H3.6C2.13 6.5 1.5 5.87 1.5 4.4V3.6C1.5 2.13 2.13 1.5 3.6 1.5ZM11.6 1.5H12.4C13.87 1.5 14.5 2.13 14.5 3.6V4.4C14.5 5.87 13.87 6.5 12.4 6.5H11.6C10.13 6.5 9.5 5.87 9.5 4.4V3.6C9.5 2.13 10.13 1.5 11.6 1.5ZM3.6 9.5H4.4C5.87 9.5 6.5 10.13 6.5 11.6V12.4C6.5 13.87 5.87 14.5 4.4 14.5H3.6C2.13 14.5 1.5 13.87 1.5 12.4V11.6C1.5 10.13 2.13 9.5 3.6 9.5ZM11.6 9.5H12.4C13.87 9.5 14.5 10.13 14.5 11.6V12.4C14.5 13.87 13.87 14.5 12.4 14.5H11.6C10.13 14.5 9.5 13.87 9.5 12.4V11.6C9.5 10.13 10.13 9.5 11.6 9.5Z',
);
export const StopFillIcon = nodFillIcon(
  'M5.54 3H10.46C12.24 3 13 3.76 13 5.54V10.46C13 12.24 12.24 13 10.46 13H5.54C3.76 13 3 12.24 3 10.46V5.54C3 3.76 3.76 3 5.54 3Z',
);
export const TreeStructureIcon = phosphorIcon(
  'M160,112h48a16,16,0,0,0,16-16V48a16,16,0,0,0-16-16H160a16,16,0,0,0-16,16V64H128a24,24,0,0,0-24,24v32H72v-8A16,16,0,0,0,56,96H24A16,16,0,0,0,8,112v32a16,16,0,0,0,16,16H56a16,16,0,0,0,16-16v-8h32v32a24,24,0,0,0,24,24h16v16a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V160a16,16,0,0,0-16-16H160a16,16,0,0,0-16,16v16H128a8,8,0,0,1-8-8V88a8,8,0,0,1,8-8h16V96A16,16,0,0,0,160,112ZM56,144H24V112H56v32Zm104,16h48v48H160Zm0-112h48V96H160Z',
);
export const WarningCircleIcon = nodIcon(
  'M1 8a7 7 0 1 0 14 0a7 7 0 1 0 -14 0ZM8 4.5V8.33M8 11.4h.01',
);
export const XIcon = nodIcon('M3.32 3.32L12.68 12.68M12.68 3.32L3.32 12.68');
