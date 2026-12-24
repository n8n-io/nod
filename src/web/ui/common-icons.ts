import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from '@phosphor-icons/react/ArrowCounterClockwise';
import { CircleNotchIcon as CircleNotch } from '@phosphor-icons/react/CircleNotch';
import { FileIcon as File } from '@phosphor-icons/react/File';
import { FileArchiveIcon as FileArchive } from '@phosphor-icons/react/FileArchive';
import { FileAudioIcon as FileAudio } from '@phosphor-icons/react/FileAudio';
import { FileCodeIcon as FileCode } from '@phosphor-icons/react/FileCode';
import { FileImageIcon as FileImage } from '@phosphor-icons/react/FileImage';
import { FileVideoIcon as FileVideo } from '@phosphor-icons/react/FileVideo';
import { LinkBreakIcon as LinkBreak } from '@phosphor-icons/react/LinkBreak';
import { ListBulletsIcon as ListBullets } from '@phosphor-icons/react/ListBullets';
import { ListNumbersIcon as ListNumbers } from '@phosphor-icons/react/ListNumbers';
import { PathIcon as Path } from '@phosphor-icons/react/Path';
import { PauseIcon as Pause } from '@phosphor-icons/react/Pause';
import { PlayIcon as Play } from '@phosphor-icons/react/Play';
import { PresentationIcon as Presentation } from '@phosphor-icons/react/Presentation';
import { RepeatIcon as Repeat } from '@phosphor-icons/react/Repeat';
import { SmileyIcon as Smiley } from '@phosphor-icons/react/Smiley';
import { SquareIcon as Square } from '@phosphor-icons/react/Square';
import { TableIcon as Table } from '@phosphor-icons/react/Table';
import { TextBIcon as TextB } from '@phosphor-icons/react/TextB';
import { TextItalicIcon as TextItalic } from '@phosphor-icons/react/TextItalic';
import { TextUnderlineIcon as TextUnderline } from '@phosphor-icons/react/TextUnderline';
import { TreeStructureIcon as TreeStructure } from '@phosphor-icons/react/TreeStructure';
import { filledIcon, nodIcon, phosphorIcon } from './core-icons';
import {
  appsPath,
  arrowDownPath,
  arrowLeftPath,
  bellPath,
  brainPath,
  bugPath,
  calendarPath,
  checkPath,
  checklistPath,
  chevronPath,
  chevronRightPath,
  copyPath,
  downloadPath,
  externalBoxPath,
  externalPath,
  gaugePath,
  keyPath,
  linkPath,
  micPath,
  monitorPath,
  morePath,
  paperclipPath,
  pencilPath,
  plusPath,
  replyPath,
  searchPath,
  sendPath,
  settingsPath,
  sheetPath,
  shieldCheckPath,
  trashPath,
  vaultPath,
  warningPath,
} from './nod-icons';

export * from './core-icons';

export const ArrowBendUpLeftIcon = nodIcon(replyPath);
export const ArrowCounterClockwiseIcon = phosphorIcon(ArrowCounterClockwise);
export const ArrowDownIcon = nodIcon(arrowDownPath);
export const ArrowLeftIcon = nodIcon(arrowLeftPath);
export const ArrowSquareOutIcon = nodIcon(externalBoxPath);
export const ArrowUpRightIcon = nodIcon(externalPath);
export const BellIcon = nodIcon(bellPath);
export const BrainIcon = nodIcon(brainPath);
export const BugIcon = nodIcon(bugPath);
export const CalendarDotsIcon = nodIcon(calendarPath);
export const CaretDownIcon = nodIcon(chevronPath);
export const CaretRightIcon = nodIcon(chevronRightPath);
export const CheckIcon = nodIcon(checkPath);
export const CircleNotchIcon = phosphorIcon(CircleNotch);
export const CopyIcon = nodIcon(copyPath);
export const DotsThreeIcon = nodIcon(morePath);
export const DownloadSimpleIcon = nodIcon(downloadPath);
export const FileIcon = phosphorIcon(File);
export const FileArchiveIcon = phosphorIcon(FileArchive);
export const FileAudioIcon = phosphorIcon(FileAudio);
export const FileCodeIcon = phosphorIcon(FileCode);
export const FileImageIcon = phosphorIcon(FileImage);
export const FileTextIcon = nodIcon(sheetPath);
export const FileVideoIcon = phosphorIcon(FileVideo);
export const GaugeIcon = nodIcon(gaugePath);
export const GearIcon = nodIcon(settingsPath);
export const KeyIcon = nodIcon(keyPath);
export const LinkIcon = nodIcon(linkPath);
export const LinkBreakIcon = phosphorIcon(LinkBreak);
export const ListBulletsIcon = phosphorIcon(ListBullets);
export const ListChecksIcon = nodIcon(checklistPath);
export const ListNumbersIcon = phosphorIcon(ListNumbers);
export const MagnifyingGlassIcon = nodIcon(searchPath);
export const MicrophoneIcon = nodIcon(micPath);
export const MonitorIcon = nodIcon(monitorPath);
export const PaperPlaneTiltIcon = nodIcon(sendPath);
export const PaperclipIcon = nodIcon(paperclipPath);
export const PathIcon = phosphorIcon(Path);
export const PauseIcon = phosphorIcon(Pause);
export const PauseFillIcon = filledIcon(Pause);
export const PencilSimpleIcon = nodIcon(pencilPath);
export const PlayIcon = phosphorIcon(Play);
export const PlayFillIcon = filledIcon(Play);
export const PlusIcon = nodIcon(plusPath);
export const PresentationIcon = phosphorIcon(Presentation);
export const RepeatIcon = phosphorIcon(Repeat);
export const ShieldCheckIcon = nodIcon(shieldCheckPath);
export const SmileyIcon = phosphorIcon(Smiley);
export const SquareIcon = phosphorIcon(Square);
export const SquareFillIcon = filledIcon(Square);
export const SquaresFourIcon = nodIcon(appsPath);
export const TableIcon = phosphorIcon(Table);
export const TextBIcon = phosphorIcon(TextB);
export const TextItalicIcon = phosphorIcon(TextItalic);
export const TextUnderlineIcon = phosphorIcon(TextUnderline);
export const TrashIcon = nodIcon(trashPath);
export const TreeStructureIcon = phosphorIcon(TreeStructure);
export const VaultIcon = nodIcon(vaultPath);
export const WarningCircleIcon = nodIcon(warningPath);
