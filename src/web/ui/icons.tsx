import { AirplaneTiltIcon as AirplaneTilt } from '@phosphor-icons/react/AirplaneTilt';
import { ArrowClockwiseIcon as ArrowClockwise } from '@phosphor-icons/react/ArrowClockwise';
import { ArrowUUpLeftIcon as ArrowUUpLeft } from '@phosphor-icons/react/ArrowUUpLeft';
import { ArrowUUpRightIcon as ArrowUUpRight } from '@phosphor-icons/react/ArrowUUpRight';
import { ArrowsClockwiseIcon as ArrowsClockwise } from '@phosphor-icons/react/ArrowsClockwise';
import { ArrowsInSimpleIcon as ArrowsInSimple } from '@phosphor-icons/react/ArrowsInSimple';
import { ArrowsMergeIcon as ArrowsMerge } from '@phosphor-icons/react/ArrowsMerge';
import { ArrowsSplitIcon as ArrowsSplit } from '@phosphor-icons/react/ArrowsSplit';
import { ChartBarIcon as ChartBar } from '@phosphor-icons/react/ChartBar';
import { ChatTextIcon as ChatText } from '@phosphor-icons/react/ChatText';
import { CheckCircleIcon as CheckCircle } from '@phosphor-icons/react/CheckCircle';
import { CircleIcon as Circle } from '@phosphor-icons/react/Circle';
import { CircleDashedIcon as CircleDashed } from '@phosphor-icons/react/CircleDashed';
import { ClockIcon as Clock } from '@phosphor-icons/react/Clock';
import { CodeIcon as Code } from '@phosphor-icons/react/Code';
import { CreditCardIcon as CreditCard } from '@phosphor-icons/react/CreditCard';
import { CursorIcon as Cursor } from '@phosphor-icons/react/Cursor';
import { DatabaseIcon as Database } from '@phosphor-icons/react/Database';
import { FlagIcon as Flag } from '@phosphor-icons/react/Flag';
import { FolderIcon as Folder } from '@phosphor-icons/react/Folder';
import { ForkKnifeIcon as ForkKnife } from '@phosphor-icons/react/ForkKnife';
import { GameControllerIcon as GameController } from '@phosphor-icons/react/GameController';
import { GridFourIcon as GridFour } from '@phosphor-icons/react/GridFour';
import { HandIcon as Hand } from '@phosphor-icons/react/Hand';
import { HardDrivesIcon as HardDrives } from '@phosphor-icons/react/HardDrives';
import { HashIcon as Hash } from '@phosphor-icons/react/Hash';
import { HeartIcon as Heart } from '@phosphor-icons/react/Heart';
import { HighlighterIcon as Highlighter } from '@phosphor-icons/react/Highlighter';
import { HourglassIcon as Hourglass } from '@phosphor-icons/react/Hourglass';
import { KeyboardIcon as Keyboard } from '@phosphor-icons/react/Keyboard';
import { LeafIcon as Leaf } from '@phosphor-icons/react/Leaf';
import { LightbulbIcon as Lightbulb } from '@phosphor-icons/react/Lightbulb';
import { MapPinIcon as MapPin } from '@phosphor-icons/react/MapPin';
import { ProhibitIcon as Prohibit } from '@phosphor-icons/react/Prohibit';
import { QuestionIcon as Question } from '@phosphor-icons/react/Question';
import { RobotIcon as Robot } from '@phosphor-icons/react/Robot';
import { ScanIcon as Scan } from '@phosphor-icons/react/Scan';
import { SlidersHorizontalIcon as SlidersHorizontal } from '@phosphor-icons/react/SlidersHorizontal';
import { UserIcon as User } from '@phosphor-icons/react/User';
import { UsersIcon as Users } from '@phosphor-icons/react/Users';
import { WebhooksLogoIcon as WebhooksLogo } from '@phosphor-icons/react/WebhooksLogo';
import { WrenchIcon as Wrench } from '@phosphor-icons/react/Wrench';
import { nodIcon, phosphorIcon } from './core-icons';
import {
  arrowRightPath,
  chatPath,
  chevronLeftPath,
  expandPath,
  filterPath,
  globePath,
  importPath,
  lockPath,
  minusPath,
  moonPath,
  sunPath,
} from './nod-icons';

export * from './common-icons';

export const AirplaneTiltIcon = phosphorIcon(AirplaneTilt);
export const ArrowClockwiseIcon = phosphorIcon(ArrowClockwise);
export const ArrowRightIcon = nodIcon(arrowRightPath);
export const ArrowUUpLeftIcon = phosphorIcon(ArrowUUpLeft);
export const ArrowUUpRightIcon = phosphorIcon(ArrowUUpRight);
export const ArrowsClockwiseIcon = phosphorIcon(ArrowsClockwise);
export const ArrowsInSimpleIcon = phosphorIcon(ArrowsInSimple);
export const ArrowsMergeIcon = phosphorIcon(ArrowsMerge);
export const ArrowsOutSimpleIcon = nodIcon(expandPath);
export const ArrowsSplitIcon = phosphorIcon(ArrowsSplit);
export const CaretLeftIcon = nodIcon(chevronLeftPath);
export const ChartBarIcon = phosphorIcon(ChartBar);
export const ChatCircleIcon = nodIcon(chatPath);
export const ChatTextIcon = phosphorIcon(ChatText);
export const CheckCircleIcon = phosphorIcon(CheckCircle);
export const CircleIcon = phosphorIcon(Circle);
export const CircleDashedIcon = phosphorIcon(CircleDashed);
export const ClockIcon = phosphorIcon(Clock);
export const CodeIcon = phosphorIcon(Code);
export const CreditCardIcon = phosphorIcon(CreditCard);
export const CursorIcon = phosphorIcon(Cursor);
export const DatabaseIcon = phosphorIcon(Database);
export const FlagIcon = phosphorIcon(Flag);
export const FolderIcon = phosphorIcon(Folder);
export const ForkKnifeIcon = phosphorIcon(ForkKnife);
export const FilterIcon = nodIcon(filterPath);
export const GameControllerIcon = phosphorIcon(GameController);
export const GlobeIcon = nodIcon(globePath);
export const GridFourIcon = phosphorIcon(GridFour);
export const HandIcon = phosphorIcon(Hand);
export const HardDrivesIcon = phosphorIcon(HardDrives);
export const HashIcon = phosphorIcon(Hash);
export const HeartIcon = phosphorIcon(Heart);
export const HighlighterIcon = phosphorIcon(Highlighter);
export const HourglassIcon = phosphorIcon(Hourglass);
export const KeyboardIcon = phosphorIcon(Keyboard);
export const LeafIcon = phosphorIcon(Leaf);
export const LightbulbIcon = phosphorIcon(Lightbulb);
export const LockKeyIcon = nodIcon(lockPath);
export const MapPinIcon = phosphorIcon(MapPin);
export const MinusIcon = nodIcon(minusPath);
export const MoonIcon = nodIcon(moonPath);
export const ProhibitIcon = phosphorIcon(Prohibit);
export const QuestionIcon = phosphorIcon(Question);
export const RobotIcon = phosphorIcon(Robot);
export const ScanIcon = phosphorIcon(Scan);
export const SlidersHorizontalIcon = phosphorIcon(SlidersHorizontal);
export const SunIcon = nodIcon(sunPath);
export const TrayArrowDownIcon = nodIcon(importPath);
export const UserIcon = phosphorIcon(User);
export const UsersIcon = phosphorIcon(Users);
export const WebhooksLogoIcon = phosphorIcon(WebhooksLogo);
export const WrenchIcon = phosphorIcon(Wrench);
