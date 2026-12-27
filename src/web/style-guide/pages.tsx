import type { ComponentType } from 'react';
import { ButtonPage, TextLinkPage, ActionMenuPage } from './actions';
import {
  ActionCardPage,
  AnswerChoicesPage,
  IntegrationCardPage,
  ConnectRowPage,
  SettingRowPage,
} from './cards';
import {
  NoticePage,
  LoadingPage,
  LiveLinePage,
  StatusPage,
  DesktopToastPage,
  SetupProgressPage,
} from './feedback';
import {
  InputPage,
  SearchFieldPage,
  SelectPage,
  TimePickerPage,
  CheckboxPage,
  SwitchPage,
  InlineNamePage,
} from './forms';
import { ColourPage, TextSizesPage, AvatarsPage, LogosPage, BrandPage } from './foundations';
import {
  TabsPage,
  SegmentedControlPage,
  FilterChipsPage,
  PageHeaderPage,
  SubpagePage,
} from './navigation';
import { DialogPage, TooltipPage } from './overlays';
import { IconsPage } from './icons';

interface GuidePage {
  id: string;
  title: string;
  ownHeader?: boolean;
  Page: ComponentType;
}

export const groups: { title: string; pages: GuidePage[] }[] = [
  {
    title: 'Foundations',
    pages: [
      { id: 'colour', title: 'Colour', Page: ColourPage },
      { id: 'text-sizes', title: 'Text sizes', Page: TextSizesPage },
      { id: 'icons', title: 'Icons', ownHeader: true, Page: IconsPage },
      { id: 'avatars', title: 'Avatars', Page: AvatarsPage },
      {
        id: 'logos',
        title: 'ServiceLogo and FileGlyph',
        Page: LogosPage,
      },
      { id: 'brand', title: 'Brand and motion', Page: BrandPage },
    ],
  },
  {
    title: 'Actions',
    pages: [
      { id: 'buttons', title: 'Button', Page: ButtonPage },
      { id: 'links', title: 'Text link', Page: TextLinkPage },
      { id: 'menus', title: 'ActionMenu', Page: ActionMenuPage },
    ],
  },
  {
    title: 'Forms',
    pages: [
      {
        id: 'inputs',
        title: 'Input and Field',
        Page: InputPage,
      },
      { id: 'search', title: 'SearchField', Page: SearchFieldPage },
      { id: 'select', title: 'Select', Page: SelectPage },
      { id: 'time', title: 'TimePicker', Page: TimePickerPage },
      { id: 'checkbox', title: 'Checkbox', Page: CheckboxPage },
      { id: 'switch', title: 'Switch', Page: SwitchPage },
      { id: 'inline-name', title: 'InlineName', Page: InlineNamePage },
    ],
  },
  {
    title: 'Navigation',
    pages: [
      { id: 'tabs', title: 'Tabs', Page: TabsPage },
      {
        id: 'segmented',
        title: 'SegmentedControl',
        Page: SegmentedControlPage,
      },
      { id: 'filters', title: 'FilterChips', Page: FilterChipsPage },
      { id: 'page-header', title: 'PageHeader', Page: PageHeaderPage },
      { id: 'subpage', title: 'SubpageHeading and SubpageLink', Page: SubpagePage },
    ],
  },
  {
    title: 'Overlays',
    pages: [
      { id: 'dialogs', title: 'Dialog and AlertDialog', Page: DialogPage },
      { id: 'tooltips', title: 'Tooltip', Page: TooltipPage },
    ],
  },
  {
    title: 'Feedback',
    pages: [
      { id: 'notices', title: 'Notice', Page: NoticePage },
      { id: 'loading', title: 'Loading and Skeleton', Page: LoadingPage },
      { id: 'live-line', title: 'LiveLine', Page: LiveLinePage },
      {
        id: 'status',
        title: 'Status marks',
        Page: StatusPage,
      },
      {
        id: 'desktop-toast',
        title: 'Desktop toast',
        Page: DesktopToastPage,
      },
      {
        id: 'setup-progress',
        title: 'SetupProgress',
        Page: SetupProgressPage,
      },
    ],
  },
  {
    title: 'Cards and rows',
    pages: [
      { id: 'action-card', title: 'ActionCard', Page: ActionCardPage },
      {
        id: 'answer-choices',
        title: 'AnswerChoices and ChoiceAnswer',
        Page: AnswerChoicesPage,
      },
      {
        id: 'integration',
        title: 'IntegrationCard',
        Page: IntegrationCardPage,
      },
      { id: 'connect-row', title: 'ConnectRow', Page: ConnectRowPage },
      { id: 'setting-row', title: 'SettingRow', Page: SettingRowPage },
    ],
  },
];

export const pages = groups.flatMap((group) => group.pages);
