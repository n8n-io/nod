import { nodIcon, phosphorIcon } from './core-icons';
import {
  arrowsMergePath,
  arrowsSplitPath,
  clockPath,
  databasePath,
  hourglassPath,
  repeatPath,
  robotPath,
  scanPath,
  webhooksLogoPath,
  wrenchPath,
} from './phosphor-icons';

export * from './common-icons';

export const AirplaneTiltIcon = nodIcon(
  'M14.24 1.76C15.1 2.61 14.9 3.82 13.97 4.74L12.26 6.45L13.31 12C13.54 13.17 12.07 14.18 11.37 13L9.24 9.5L7.37 11.35L7.57 13.55C7.65 14.71 6.41 15.19 5.78 14.25L4.24 11.76L1.75 10.22C0.81 9.59 1.29 8.35 2.45 8.43L4.65 8.63L6.5 6.76L3 4.63C1.82 3.93 2.83 2.46 4 2.69L9.55 3.74L11.26 2.03C12.18 1.1 13.39 0.9 14.24 1.76Z',
);
export const ArrowClockwiseIcon = nodIcon(
  'M14.52 1.59V5.3H10.81M14.52 5.3L12.61 3.39A6.52 6.52 0 1 0 14.42 9.13',
);
export const ArrowRightIcon = nodIcon('M1.95 8H14.05M9.1 3.05L14.05 8L9.1 12.95');
export const ArrowUUpLeftIcon = nodIcon(
  'M5.36 1.84L1.95 5.25L5.36 8.66M1.95 5.25H10.09C12.84 5.25 14.05 6.46 14.05 9.1C14.05 11.74 12.84 12.95 10.09 12.95H6',
);
export const ArrowUUpRightIcon = nodIcon(
  'M10.64 1.84L14.05 5.25L10.64 8.66M14.05 5.25H5.91C3.16 5.25 1.95 6.46 1.95 9.1C1.95 11.74 3.16 12.95 5.91 12.95H10',
);
export const ArrowsClockwiseIcon = nodIcon(
  'M1.53 7.12A6.52 6.52 0 0 1 12.61 3.39L14.52 5.3M14.52 1.59V5.3H10.81M14.47 8.88A6.52 6.52 0 0 1 3.39 12.61L1.48 10.7M1.48 14.41V10.7H5.19',
);
export const ArrowsInSimpleIcon = nodIcon(
  'M9.43 2.06V6.57H13.94M9.43 6.57L14.05 1.95M6.57 13.94V9.43H2.06M6.57 9.43L1.95 14.05',
);
export const ArrowsMergeIcon = phosphorIcon(arrowsMergePath);
export const ArrowsOutSimpleIcon = nodIcon(
  'M9.43 1.95H14.05V6.57M14.05 1.95L9.32 6.68M6.57 14.05H1.95V9.43M1.95 14.05L6.68 9.32',
);
export const ArrowsSplitIcon = phosphorIcon(arrowsSplitPath);
export const CaretLeftIcon = nodIcon('M10.2 3.6L5.8 8L10.2 12.4');
export const ChatCircleIcon = nodIcon(
  'M8 1C11.86 1 15 4.14 15 8C15 11.86 11.86 15 8 15C6.85 15 5.75 14.73 4.8 14.23C4.5 14.08 4.21 14.05 3.89 14.13L2.46 14.53C1.75 14.71 1.29 14.25 1.47 13.54L1.87 12.11C1.95 11.79 1.92 11.5 1.77 11.2C1.27 10.25 1 9.15 1 8C1 4.14 4.14 1 8 1Z',
);
export const CheckCircleIcon = nodIcon(
  'M1 8a7 7 0 1 0 14 0a7 7 0 1 0 -14 0ZM5.15 8.33L7.12 10.3L10.96 5.92',
);
export const CircleIcon = nodIcon('M1 8a7 7 0 1 0 14 0a7 7 0 1 0 -14 0Z');
export const ClockIcon = phosphorIcon(clockPath);
export const CodeIcon = nodIcon('M4.5 4.5L1 8L4.5 11.5M11.5 4.5L15 8L11.5 11.5M8.95 3L7.05 13');
export const CreditCardIcon = nodIcon(
  'M3.6 3.5H12.4C14.22 3.5 15 4.28 15 6.1V9.9C15 11.72 14.22 12.5 12.4 12.5H3.6C1.78 12.5 1 11.72 1 9.9V6.1C1 4.28 1.78 3.5 3.6 3.5ZM1 6.5H15M4 9.6H6.2',
);
export const CursorIcon = nodIcon(
  'M2.95 1.36C1.8 0.98 0.98 1.8 1.36 2.95L4.93 13.38C5.42 14.8 7 14.91 7.67 13.54L9.43 9.92C9.54 9.7 9.7 9.54 9.92 9.43L13.54 7.67C14.91 7 14.8 5.42 13.38 4.93Z',
);
export const DatabaseIcon = phosphorIcon(databasePath);
export const FilterIcon = nodIcon('M1.84 4.04H14.16M4.37 8H11.63M6.9 11.96H9.1');
export const FlagIcon = nodIcon(
  'M2.5 15V1.9C4.3 0.8 6 0.8 8 1.7C10 2.6 11.7 2.6 13.5 1.7V8.9C11.7 9.9 10 9.9 8 9C6 8.1 4.3 8.1 2.5 9.1',
);
export const FolderIcon = nodIcon(
  'M1 5.24V10.45C1 12.6 1.96 13.5 4.26 13.5H11.72C14.03 13.5 15 12.6 15 10.45V7.08C15 4.94 14.03 4.04 11.72 4.04H9C8.21 4.04 7.88 3.91 7.39 3.4L7.12 3.12C6.62 2.64 6.24 2.5 5.47 2.5H3.93C1.96 2.5 1 3.4 1 5.24Z',
);
export const ForkKnifeIcon = nodIcon(
  'M2.25 1V4.2C2.25 6.3 3.1 7.2 5 7.2C6.9 7.2 7.75 6.3 7.75 4.2V1M5 1V15M13.75 15V1C11.8 1.6 10.75 3.9 10.75 7C10.75 8.7 11.3 9.4 12.7 9.4H13.75',
);
export const GameControllerIcon = nodIcon(
  'M8 2.91H11.17C12.93 2.91 13.86 3.76 14.24 5.63L14.9 9.48C15.28 11.79 14.57 13.11 13.14 13.11C12.05 13.11 11.5 12.45 10.96 11.46C10.5 10.69 10.08 10.36 9.2 10.36H8L6.8 10.36C5.92 10.36 5.5 10.69 5.04 11.46C4.5 12.45 3.95 13.11 2.86 13.11C1.43 13.11 0.72 11.79 1.1 9.48L1.76 5.63C2.14 3.76 3.07 2.91 4.83 2.91L8 2.91ZM5.26 5.19V8.05M3.84 6.62H6.69M9.86 7.61h.01M11.72 5.74h.01',
);
export const GlobeIcon = nodIcon(
  'M1 8a7 7 0 1 0 14 0a7 7 0 1 0 -14 0ZM8 1C5.92 2.96 4.84 5.34 4.84 8C4.84 10.66 5.92 13.04 8 15C10.08 13.04 11.16 10.66 11.16 8C11.16 5.34 10.08 2.96 8 1ZM1 8H15',
);
export const GridFourIcon = nodIcon(
  'M4.8 1.5H11.2C13.51 1.5 14.5 2.49 14.5 4.8V11.2C14.5 13.51 13.51 14.5 11.2 14.5H4.8C2.49 14.5 1.5 13.51 1.5 11.2V4.8C1.5 2.49 2.49 1.5 4.8 1.5ZM8 1.5V14.5M1.5 8H14.5',
);
export const HandIcon = nodIcon(
  'M4.79 9.09V4.07C4.79 1.79 8.02 1.79 8.02 4.07M8.02 7.04V2.7C8.02 0.42 11.26 0.42 11.26 2.7V7.04M11.26 5C11.26 2.7 14.5 2.7 14.5 5V9.09C14.5 12.85 12.55 15 9.42 15H9.1C7.05 15 5.86 14.33 4.68 12.96L1.87 9.77C0.69 8.29 2.63 6.58 3.92 7.95L4.79 9.09',
);
export const HeartIcon = nodIcon(
  'M8 3.94C8.77 2.4 9.97 1.75 11.29 1.75C13.5 1.75 15 3.39 15 5.81C15 9.32 11.73 11.84 9.21 13.71C8.77 14.03 8.44 14.2 8 14.2C7.56 14.2 7.23 14.03 6.79 13.71C4.27 11.84 1 9.32 1 5.81C1 3.39 2.5 1.75 4.71 1.75C6.03 1.75 7.23 2.4 8 3.94Z',
);
export const HighlighterIcon = nodIcon(
  'M9.55 2.36L4.79 7.12C4.13 7.78 4.13 8.44 4.79 9.11L6.78 11.1C7.45 11.76 8.11 11.76 8.77 11.1L13.53 6.34C14.63 5.24 14.63 4.35 13.53 3.25L12.64 2.36C11.54 1.26 10.65 1.26 9.55 2.36ZM4.35 8.44L1.48 13.97H6.23L7.45 11.54M10.21 13.97H14.52',
);
export const HourglassIcon = phosphorIcon(hourglassPath);
export const KeyboardIcon = nodIcon(
  'M3.6 3.5H12.4C14.22 3.5 15 4.28 15 6.1V9.9C15 11.72 14.22 12.5 12.4 12.5H3.6C1.78 12.5 1 11.72 1 9.9V6.1C1 4.28 1.78 3.5 3.6 3.5ZM4.1 6.5a0.2 0.2 0 1 0 0.4 0a0.2 0.2 0 1 0 -0.4 0ZM4.3 6.5h.01M6.57 6.5a0.2 0.2 0 1 0 0.4 0a0.2 0.2 0 1 0 -0.4 0ZM6.77 6.5h.01M9.03 6.5a0.2 0.2 0 1 0 0.4 0a0.2 0.2 0 1 0 -0.4 0ZM9.23 6.5h.01M11.5 6.5a0.2 0.2 0 1 0 0.4 0a0.2 0.2 0 1 0 -0.4 0ZM11.7 6.5h.01M5.1 9.5H10.9',
);
export const LeafIcon = nodIcon(
  'M13.64 1.5C14.19 1.5 14.5 1.81 14.5 2.36C14.5 9.11 11.76 13.09 7.45 13.09C4.57 13.09 2.58 11.21 2.58 8.44C2.58 4.24 6.89 1.5 13.64 1.5ZM1.5 14.5L8.88 7.12',
);
export const LightbulbIcon = nodIcon(
  'M8 1C11.16 1 13.26 3.18 13.26 6.16C13.26 7.93 12.5 9.14 11.59 10.08C10.95 10.74 10.68 11.24 10.68 12H8L5.32 12C5.32 11.24 5.05 10.74 4.41 10.08C3.5 9.14 2.74 7.93 2.74 6.16C2.74 3.18 4.84 1 8 1ZM6.5 15H9.5',
);
export const LockKeyIcon = nodIcon(
  'M5.66 6.77H10.34C12.55 6.77 13.5 7.69 13.5 9.84V11.92C13.5 14.07 12.55 15 10.34 15H5.66C3.45 15 2.5 14.07 2.5 11.92V9.84C2.5 7.69 3.45 6.77 5.66 6.77ZM4.73 6.77V4.4C4.73 2.09 5.86 1 8 1C10.14 1 11.27 2.09 11.27 4.4V6.77M8 10.08V11.72',
);
export const MapPinIcon = nodIcon(
  'M8 1C11.24 1 13.5 3.39 13.5 6.57C13.5 9.65 11.24 12.06 9.4 14.15C8.97 14.7 8.54 15 8 15C7.46 15 7.03 14.7 6.6 14.15C4.76 12.06 2.5 9.65 2.5 6.57C2.5 3.39 4.76 1 8 1ZM6.09 6.57a1.91 1.91 0 1 0 3.82 0a1.91 1.91 0 1 0 -3.82 0Z',
);
export const MinusIcon = nodIcon('M2.5 8H13.5');
export const MoonIcon = nodIcon(
  'M6.35 1.5A6.84 6.84 0 1 0 14.5 9.65C14.69 8.55 13.71 8.05 12.61 8.55C9 10.14 5.86 7 7.45 3.39C7.95 2.29 7.45 1.31 6.35 1.5Z',
);
export const RepeatIcon = phosphorIcon(repeatPath);
export const RobotIcon = phosphorIcon(robotPath);
export const ScanIcon = phosphorIcon(scanPath);
export const SunIcon = nodIcon(
  'M5 8a3 3 0 1 0 6 0a3 3 0 1 0 -6 0ZM8 2.08L8 1M12.19 3.81L12.95 3.05M13.92 8L15 8M12.19 12.19L12.95 12.95M8 13.92L8 15M3.81 12.19L3.05 12.95M2.08 8L1 8M3.81 3.81L3.05 3.05',
);
export const TrayArrowDownIcon = nodIcon(
  'M2.95 6C1.58 6.26 1 7.14 1 8.96V10.88C1 13.47 2 14.5 4.59 14.5H11.4C13.97 14.5 15 13.47 15 10.88V8.96C15 7.14 14.41 6.26 13.04 6M8 1V11.05M5.14 8.18L8 11.05L10.85 8.18',
);
export const WebhooksLogoIcon = phosphorIcon(webhooksLogoPath);
export const WrenchIcon = phosphorIcon(wrenchPath);
