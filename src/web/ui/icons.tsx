import { ArrowsMergeIcon as ArrowsMerge } from '@phosphor-icons/react/ArrowsMerge';
import { ArrowsSplitIcon as ArrowsSplit } from '@phosphor-icons/react/ArrowsSplit';
import { ClockIcon as Clock } from '@phosphor-icons/react/Clock';
import { DatabaseIcon as Database } from '@phosphor-icons/react/Database';
import { HourglassIcon as Hourglass } from '@phosphor-icons/react/Hourglass';
import { RepeatIcon as Repeat } from '@phosphor-icons/react/Repeat';
import { RobotIcon as Robot } from '@phosphor-icons/react/Robot';
import { ScanIcon as Scan } from '@phosphor-icons/react/Scan';
import { WebhooksLogoIcon as WebhooksLogo } from '@phosphor-icons/react/WebhooksLogo';
import { WrenchIcon as Wrench } from '@phosphor-icons/react/Wrench';
import { nodIcon, phosphorIcon } from './core-icons';
import {
  arrowRightPath,
  bulbPath,
  cardPath,
  chatPath,
  checkCirclePath,
  chevronLeftPath,
  circlePath,
  codePath,
  collapsePath,
  cursorPath,
  expandPath,
  filterPath,
  flagPath,
  folderPath,
  foodPath,
  gamePath,
  globePath,
  gridPath,
  handPath,
  heartPath,
  highlighterPath,
  importPath,
  keyboardPath,
  leafPath,
  lockPath,
  minusPath,
  moonPath,
  pinPath,
  planePath,
  redoPath,
  refreshPath,
  reloadPath,
  sunPath,
  undoPath,
} from './nod-icons';

export * from './common-icons';

export const AirplaneTiltIcon = nodIcon(planePath);
export const ArrowClockwiseIcon = nodIcon(reloadPath);
export const ArrowRightIcon = nodIcon(arrowRightPath);
export const ArrowUUpLeftIcon = nodIcon(undoPath);
export const ArrowUUpRightIcon = nodIcon(redoPath);
export const ArrowsClockwiseIcon = nodIcon(refreshPath);
export const ArrowsInSimpleIcon = nodIcon(collapsePath);
export const ArrowsMergeIcon = phosphorIcon(ArrowsMerge);
export const ArrowsOutSimpleIcon = nodIcon(expandPath);
export const ArrowsSplitIcon = phosphorIcon(ArrowsSplit);
export const CaretLeftIcon = nodIcon(chevronLeftPath);
export const ChatCircleIcon = nodIcon(chatPath);
export const CheckCircleIcon = nodIcon(checkCirclePath);
export const CircleIcon = nodIcon(circlePath);
export const ClockIcon = phosphorIcon(Clock);
export const CodeIcon = nodIcon(codePath);
export const CreditCardIcon = nodIcon(cardPath);
export const CursorIcon = nodIcon(cursorPath);
export const DatabaseIcon = phosphorIcon(Database);
export const FilterIcon = nodIcon(filterPath);
export const FlagIcon = nodIcon(flagPath);
export const FolderIcon = nodIcon(folderPath);
export const ForkKnifeIcon = nodIcon(foodPath);
export const GameControllerIcon = nodIcon(gamePath);
export const GlobeIcon = nodIcon(globePath);
export const GridFourIcon = nodIcon(gridPath);
export const HandIcon = nodIcon(handPath);
export const HeartIcon = nodIcon(heartPath);
export const HighlighterIcon = nodIcon(highlighterPath);
export const HourglassIcon = phosphorIcon(Hourglass);
export const KeyboardIcon = nodIcon(keyboardPath);
export const LeafIcon = nodIcon(leafPath);
export const LightbulbIcon = nodIcon(bulbPath);
export const LockKeyIcon = nodIcon(lockPath);
export const MapPinIcon = nodIcon(pinPath);
export const MinusIcon = nodIcon(minusPath);
export const MoonIcon = nodIcon(moonPath);
export const RepeatIcon = phosphorIcon(Repeat);
export const RobotIcon = phosphorIcon(Robot);
export const ScanIcon = phosphorIcon(Scan);
export const SunIcon = nodIcon(sunPath);
export const TrayArrowDownIcon = nodIcon(importPath);
export const WebhooksLogoIcon = phosphorIcon(WebhooksLogo);
export const WrenchIcon = phosphorIcon(Wrench);
