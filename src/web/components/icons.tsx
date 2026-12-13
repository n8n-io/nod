import type { JSX, SVGProps } from 'react';
import {
  CreditCard as LucideCreditCard,
  FileAudio as LucideFileAudio,
  FileImage as LucideFileImage,
  FileSpreadsheet as LucideFileSpreadsheet,
  FileVideo as LucideFileVideo,
  Gamepad2 as LucideGamepad2,
  Hand as LucideHand,
  Heart as LucideHeart,
  Highlighter as LucideHighlighter,
  KeyRound as LucideKeyRound,
  Keyboard as LucideKeyboard,
  Leaf as LucideLeaf,
  Merge as LucideMerge,
  ListOrdered as LucideListOrdered,
  MapPin as LucideMapPin,
  Monitor as LucideMonitor,
  Moon as LucideMoon,
  Pause as LucidePause,
  Plane as LucidePlane,
  Presentation as LucidePresentation,
  Repeat as LucideRepeat,
  Route as LucideRoute,
  Scan as LucideScan,
  Shuffle as LucideShuffle,
  Users as LucideUsers,
  Utensils as LucideUtensils,
  Webhook as LucideWebhook,
  type LucideIcon,
} from 'lucide-react';
import { clsx as cn } from 'clsx';
import * as drawings from './icon-drawings';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'ref'> & {
  size?: number;
  solid?: boolean;
  strokeWidth?: number | string;
};

export type IconComponent = (props: IconProps) => JSX.Element;

function n8nIcon(drawing: drawings.IconDrawing): IconComponent {
  return function Icon({ size = 16, solid = false, strokeWidth, className, ...props }) {
    void strokeWidth;
    const small = size <= 14 ? (solid ? drawing.solid12 : drawing.outline12) : undefined;
    const path = small ?? (solid ? drawing.solid16 : drawing.outline16);
    const grid = small ? 12 : 16;
    const pixels = small ? 12 : size <= 18 ? 16 : size;
    const labelled = Boolean(props['aria-label'] || props['aria-labelledby'] || props.role);
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={pixels}
        height={pixels}
        viewBox={typeof path === 'string' ? `0 0 ${grid} ${grid}` : path.viewBox}
        fill="currentColor"
        aria-hidden={labelled ? undefined : true}
        className={cn('icon', className)}
        {...props}
      >
        <path d={typeof path === 'string' ? path : path.d} />
      </svg>
    );
  };
}

function lucideIcon(Component: LucideIcon): IconComponent {
  return function Icon({ solid, ...props }) {
    void solid;
    return <Component {...props} />;
  };
}

export const AlertCircle = n8nIcon(drawings.drawExclamationCircle);
export const ArrowDown = n8nIcon(drawings.drawArrowDown);
export const ArrowLeft = n8nIcon(drawings.drawArrowLeft);
export const ArrowRight = n8nIcon(drawings.drawArrowRight);
export const ArrowUp = n8nIcon(drawings.drawArrowUp);
export const ArrowUpRight = n8nIcon(drawings.drawArrowUpRight);
export const Bell = n8nIcon(drawings.drawBell);
export const Blocks = n8nIcon(drawings.drawBlocks);
export const Bold = n8nIcon(drawings.drawTextB);
export const Bot = n8nIcon(drawings.drawRobot);
export const Brain = n8nIcon(drawings.drawBrain);
export const Bug = n8nIcon(drawings.drawBug);
export const CalendarClock = n8nIcon(drawings.drawCalendar);
export const ChartColumn = n8nIcon(drawings.drawChartBars);
export const Check = n8nIcon(drawings.drawCheck);
export const ChevronDown = n8nIcon(drawings.drawChevronDown);
export const ChevronLeft = n8nIcon(drawings.drawChevronLeft);
export const ChevronRight = n8nIcon(drawings.drawChevronRight);
export const Circle = n8nIcon(drawings.drawCircle);
export const CircleAlert = n8nIcon(drawings.drawExclamationCircle);
export const CircleCheck = n8nIcon(drawings.drawCheckCircle);
export const CircleDashed = n8nIcon(drawings.drawCircleDashed);
export const CircleHelp = n8nIcon(drawings.drawQuestionCircle);
export const CircleSlash = n8nIcon(drawings.drawSlashCircle);
export const Clock = n8nIcon(drawings.drawClock);
export const Clock3 = n8nIcon(drawings.drawClock);
export const Code = n8nIcon(drawings.drawBracketsCurly);
export const CodeXml = n8nIcon(drawings.drawBracketsCurly);
export const Copy = n8nIcon(drawings.drawCopy);
export const CornerUpLeft = n8nIcon(drawings.drawArrowUUpLeft);
export const Database = n8nIcon(drawings.drawDatabase);
export const Download = n8nIcon(drawings.drawArrowCircleDown);
export const Envelope = n8nIcon(drawings.drawEnvelope);
export const Ellipsis = n8nIcon(drawings.drawDotsHorizontal);
export const ExternalLink = n8nIcon(drawings.drawArrowSquareOut);
export const Eye = n8nIcon(drawings.drawEyes);
export const EyeOff = n8nIcon(drawings.drawEyesSlash);
export const File = n8nIcon(drawings.drawFile);
export const FileArchive = n8nIcon(drawings.drawArchive);
export const FileCode = n8nIcon(drawings.drawFileCode);
export const FileJson = n8nIcon(drawings.drawFileCode);
export const FileText = n8nIcon(drawings.drawFileText);
export const Filter = n8nIcon(drawings.drawFilter);
export const Flag = n8nIcon(drawings.drawFlag);
export const Folder = n8nIcon(drawings.drawFolder);
export const Gauge = n8nIcon(drawings.drawGauge);
export const Globe = n8nIcon(drawings.drawGlobe);
export const Globe2 = n8nIcon(drawings.drawGlobe);
export const Hash = n8nIcon(drawings.drawHash);
export const Hourglass = n8nIcon(drawings.drawHourglass);
export const Import = n8nIcon(drawings.drawArrowBlockDown);
export const Italic = n8nIcon(drawings.drawTextItalics);
export const LayoutGrid = n8nIcon(drawings.drawGrid);
export const Lightbulb = n8nIcon(drawings.drawLightbulb);
export const Link2 = n8nIcon(drawings.drawLink);
export const List = n8nIcon(drawings.drawListBullets);
export const ListChecks = n8nIcon(drawings.drawListChecks);
export const ListFilter = n8nIcon(drawings.drawFilter);
export const LoaderCircle = n8nIcon(drawings.drawSpinner);
export const LockKeyhole = n8nIcon(drawings.drawLockLocked);
export const Maximize2 = n8nIcon(drawings.drawArrowsOut);
export const MessageCircle = n8nIcon(drawings.drawChatBubble);
export const MessageSquare = n8nIcon(drawings.drawChatBubble);
export const MessageSquareText = n8nIcon(drawings.drawChatBubble);
export const Mic = n8nIcon(drawings.drawMicrophone);
export const Minimize2 = n8nIcon(drawings.drawArrowsIn);
export const Minus = n8nIcon(drawings.drawMinus);
export const MousePointer2 = n8nIcon(drawings.drawMousePointer);
export const MousePointerClick = n8nIcon(drawings.drawMousePointer);
export const PanelLeftClose = n8nIcon(drawings.drawSidebarLeft);
export const PanelLeftOpen = n8nIcon(drawings.drawSidebarLeft);
export const Paperclip = n8nIcon(drawings.drawPaperclip);
export const PenLine = n8nIcon(drawings.drawPencil);
export const Pencil = n8nIcon(drawings.drawPencil);
export const Play = n8nIcon(drawings.drawPlay);
export const Plus = n8nIcon(drawings.drawPlus);
export const Power = n8nIcon(drawings.drawPower);
export const Redo2 = n8nIcon(drawings.drawArrowUUpRight);
export const RefreshCw = n8nIcon(drawings.drawArrowsCw);
export const RotateCcw = n8nIcon(drawings.drawArrowsCcw);
export const RotateCw = n8nIcon(drawings.drawArrowsCw);
export const ScanSearch = n8nIcon(drawings.drawBinoculars);
export const Search = n8nIcon(drawings.drawMagnifyingGlass);
export const Send = n8nIcon(drawings.drawPaperplane);
export const Server = n8nIcon(drawings.drawHardDrive);
export const Settings = n8nIcon(drawings.drawGear);
export const ShieldCheck = n8nIcon(drawings.drawShield);
export const SlidersHorizontal = n8nIcon(drawings.drawToggles);
export const Smile = n8nIcon(drawings.drawSmileySquare);
export const SmilePlus = n8nIcon(drawings.drawSmileySquare);
export const Sparkles = n8nIcon(drawings.drawSparkle);
export const Split = n8nIcon(drawings.drawArrowsSplit);
export const Square = n8nIcon(drawings.drawSquare);
export const Sun = n8nIcon(drawings.drawSun);
export const Trash2 = n8nIcon(drawings.drawTrash);
export const Underline = n8nIcon(drawings.drawTextUnderline);
export const Undo2 = n8nIcon(drawings.drawArrowUUpLeft);
export const Unlink = n8nIcon(drawings.drawLinkSlash);
export const UserRound = n8nIcon(drawings.drawPerson);
export const Vault = n8nIcon(drawings.drawVault);
export const Workflow = n8nIcon(drawings.drawWorkflow);
export const Wrench = n8nIcon(drawings.drawWrench);
export const X = n8nIcon(drawings.drawX);
export const Zap = n8nIcon(drawings.drawLightning);

export const CreditCard = lucideIcon(LucideCreditCard);
export const FileAudio = lucideIcon(LucideFileAudio);
export const FileImage = lucideIcon(LucideFileImage);
export const FileSpreadsheet = lucideIcon(LucideFileSpreadsheet);
export const FileVideo = lucideIcon(LucideFileVideo);
export const Gamepad2 = lucideIcon(LucideGamepad2);
export const Hand = lucideIcon(LucideHand);
export const Heart = lucideIcon(LucideHeart);
export const Highlighter = lucideIcon(LucideHighlighter);
export const KeyRound = lucideIcon(LucideKeyRound);
export const Keyboard = lucideIcon(LucideKeyboard);
export const Leaf = lucideIcon(LucideLeaf);
export const ListOrdered = lucideIcon(LucideListOrdered);
export const MapPin = lucideIcon(LucideMapPin);
export const Merge = lucideIcon(LucideMerge);
export const Monitor = lucideIcon(LucideMonitor);
export const Moon = lucideIcon(LucideMoon);
export const Pause = lucideIcon(LucidePause);
export const Plane = lucideIcon(LucidePlane);
export const Presentation = lucideIcon(LucidePresentation);
export const Repeat = lucideIcon(LucideRepeat);
export const Route = lucideIcon(LucideRoute);
export const Scan = lucideIcon(LucideScan);
export const Shuffle = lucideIcon(LucideShuffle);
export const Users = lucideIcon(LucideUsers);
export const Utensils = lucideIcon(LucideUtensils);
export const Webhook = lucideIcon(LucideWebhook);
