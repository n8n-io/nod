import type { AnalyticsConfiguration } from '../../shared/analytics';
import type { ModelProvider } from '../../shared/models';
import type {
  OnboardingStep,
  ProfileCompanySize,
  ProfileScope,
  ProfileWhoFor,
} from '../../shared/onboarding';
import {
  desktopAppOpeningAvailable,
  desktopSettingsAvailable,
  takeDesktopAppOpening,
} from './desktop-bridge';
import { analyticsRoute } from './analytics-privacy';
import { feedbackActivity } from './feedback-activity';
import { requestAccountVersion } from './api';
import type { AttachmentKind } from '../../shared/attachment-kind';
import type { Presentation } from '../../shared/presentation';

export type ScheduleNoticeKind =
  | 'failed_model'
  | 'failed_usage'
  | 'failed_offline'
  | 'failed_other'
  | 'ran_late'
  | 'ran_after_skips';
export type SleepNoticeSettings = 'off' | 'on' | 'unknown';

export type AnalyticsEvents = {
  app_opened: {
    entry: 'native_setup' | 'app_ui';
    server_connection_telemetry_available?: true;
    login_item?: 'registered' | 'not_registered' | 'unknown';
    since_boot?: 'under_5m' | 'under_1h' | 'over_1h';
  };
  login_item_observed: { login_item: 'registered' | 'not_registered' };
  onboarding_step_viewed: {
    step: OnboardingStep;
    direction: 'forward' | 'back';
  };
  onboarding_step_skipped: { step: 'email' | 'notifications' };
  onboarding_profile_answered: {
    scope: ProfileScope | 'skipped';
    role_owner: boolean;
    role_freelance: boolean;
    role_agency: boolean;
    role_engineering: boolean;
    role_product: boolean;
    role_gtm: boolean;
    role_manager: boolean;
    role_student: boolean;
    role_not_working: boolean;
    role_other: boolean;
    who_for: ProfileWhoFor | 'skipped' | 'not_asked';
    company_size: ProfileCompanySize | 'skipped' | 'not_asked';
    job_email: boolean;
    job_calendar: boolean;
    job_meetings: boolean;
    job_errands: boolean;
    job_research: boolean;
    job_routines: boolean;
    job_other: boolean;
  };
  onboarding_community_opened: { channel: 'discord' | 'forum' };
  onboarding_updates_email_submitted: undefined;
  local_setting_changed:
    | { setting: 'theme'; value: 'light' | 'dark' | 'system' }
    | {
        setting: 'launch_at_login' | 'keep_awake' | 'desktop_notifications' | 'notification_sound';
        value: 'enabled' | 'disabled';
      }
    | { setting: 'browser_notifications'; value: 'enabled' | 'disabled' | 'dismissed' };
  notification_opened: { kind: 'reply' };
  app_connection_completed: { entry: 'apps' | 'chat' | 'onboarding' | 'manage' | 'suggestions' };
  app_connection_chat_requested: undefined;
  presentation_viewed: { kind: Presentation['type'] };
  presentation_action: {
    kind: Presentation['type'];
    action: 'open' | 'copy' | 'pass';
    location: 'message' | 'drawer';
  };
  schedule_notice_viewed: { kind: ScheduleNoticeKind };
  schedule_notice_action: {
    kind: ScheduleNoticeKind;
    action: 'run_now' | 'models' | 'usage' | 'server';
  };
  answer_choices_viewed: { multiple: boolean; option_count: number };
  answer_choices_selected: { multiple: boolean; option_count: number; selected_count: number };
  phone_offer_viewed: { path: 'chat' | 'form'; trigger?: 'schedule' | 'first_answer' };
  phone_offer_answered: {
    choice: 'telegram' | 'whatsapp' | 'not_now';
    path: 'chat' | 'form';
    trigger?: 'schedule' | 'first_answer';
  };
  sleep_notice_viewed: { settings: SleepNoticeSettings };
  sleep_notice_answered: { settings: SleepNoticeSettings; choice: 'turn_on' | 'not_now' | 'ok' };
  bots_intro_answered: { choice: 'create' | 'later' | 'close' };
  artifact_viewed: { kind: AttachmentKind | 'file'; location: 'message' | 'drawer' };
  artifact_action: {
    kind: AttachmentKind | 'file';
    location: 'message' | 'drawer' | 'commands' | 'composer';
    action:
      'copy' | 'download' | 'download_requested' | 'open' | 'print' | 'reveal' | 'reuse_requested';
  };
  settings_viewed: {
    tab:
      | 'general'
      | 'notifications'
      | 'models'
      | 'voice'
      | 'memory'
      | 'skills'
      | 'computer'
      | 'privacy';
  };
  chat_message_sent: {
    has_attachments: boolean;
    is_reply: boolean;
    source:
      | 'composer'
      | 'task_card'
      | 'ask_nod'
      | 'pass'
      | 'task_reply'
      | 'answer_choice'
      | 'approval_card';
    input: 'text' | 'voice';
  };
  chat_stop_requested: undefined;
  task_card_started: {
    kind?: 'immediate' | 'ongoing';
    origin: 'learned' | 'common' | 'fixed' | 'helper';
    position: number;
  };
  setup_link_clicked: { setup: 'app' | 'vault' | 'browser' };
  browser_handoff_action: { action: 'done' | 'back' | 'reload' | 'expand' | 'collapse' };
  message_reaction_changed: {
    operation: 'add' | 'remove' | 'change';
    reaction: 'thumbs_up' | 'heart' | 'joy' | 'party' | 'wow' | 'pray' | 'thumbs_down' | 'other';
    method: 'quick' | 'picker' | 'double_click' | 'menu' | 'pin';
    role: 'assistant' | 'user';
  };
  message_action: {
    action: 'copy' | 'reply';
    role: 'assistant' | 'user';
    method: 'button' | 'context_menu';
  };
  app_connect_clicked: {
    entry: 'apps' | 'chat' | 'onboarding' | 'manage' | 'suggestions';
    result: 'opened' | 'needs_access_setup' | 'channels';
  };
  model_selected: {
    provider: ModelProvider | 'other';
    entry: 'settings' | 'onboarding';
    recommended: boolean;
    source?: 'picker' | 'alternative';
  };
  attachment_added: {
    method: 'picker' | 'drop' | 'paste';
    kind: 'image' | 'pdf' | 'other';
    count: '1' | '2-5' | '6+';
  };
  task_action: {
    action:
      | 'expand'
      | 'stop'
      | 'show_in_chat'
      | 'open_browser'
      | 'show_activity'
      | 'show_commands'
      | 'reply';
  };
  tab_viewed: { page: 'apps'; tab: 'all' | 'connected' };
  ui_error: {
    area: 'application' | 'onboarding' | 'chat' | 'settings' | 'apps' | 'models';
    action: 'load' | 'save' | 'send' | 'connect' | 'disconnect' | 'prepare' | 'stop' | 'render';
  };
};

export type AnalyticsProperties<Event extends keyof AnalyticsEvents> = NonNullable<
  AnalyticsEvents[Event]
>;

export const analyticsState = {
  configuration: undefined as AnalyticsConfiguration | undefined,
  account: undefined as number | undefined,
  identity: undefined as string | null | undefined,
  surface: 'web' as 'web' | 'desktop',
  lastPage: undefined as string | undefined,
  generation: 0,
  pending: [] as {
    generation: number;
    account: number | undefined;
    event: string;
    timestamp: number;
    properties?: Record<string, unknown>;
  }[],
  viewListeners: new Set<() => void>(),
  viewed: new Set<string>(),
  connections: new Map<string, () => void>(),
  sdk: undefined as
    | {
        configure(next: AnalyticsConfiguration, changed: boolean, surveysChanged: boolean): void;
        suspend(): void;
        opened(path: string): void;
        capture(event: string, properties?: Record<string, unknown>): boolean;
      }
    | undefined,
};
const state = analyticsState;
let nativeOpeningQueue: Promise<unknown> = Promise.resolve();

export function requestNativeOpening(consented: boolean, distinctId: string | null) {
  const request = nativeOpeningQueue.then(() => takeDesktopAppOpening(consented, distinctId));
  nativeOpeningQueue = request.catch(() => null);
  return request;
}

export function suspendAnalytics() {
  state.generation++;
  state.pending.length = 0;
  state.viewed.clear();
  state.connections.clear();
  state.configuration = undefined;
  state.account = undefined;
  state.identity = undefined;
  state.lastPage = undefined;
  state.sdk?.suspend();
}

export function acceptAnalytics(next: AnalyticsConfiguration, changed: boolean) {
  state.configuration = next;
  state.account = requestAccountVersion();
  if (!changed) return;
  state.identity = next.distinctId;
  state.lastPage = undefined;
}

export function configureAnalytics(
  next: AnalyticsConfiguration | undefined,
  surface: 'web' | 'desktop' = typeof window !== 'undefined' && desktopSettingsAvailable()
    ? 'desktop'
    : 'web',
) {
  try {
    applyConfiguration(next, surface);
  } catch {
    try {
      suspendAnalytics();
    } catch {}
  }
  for (const listener of state.viewListeners) listener();
}

function applyConfiguration(next: AnalyticsConfiguration | undefined, surface: 'web' | 'desktop') {
  if (!next?.enabled) {
    if ((next || state.configuration) && desktopAppOpeningAvailable())
      void requestNativeOpening(false, null).catch(() => {});
    suspendAnalytics();
    return;
  }
  state.surface = surface;
  const surveysChanged = Boolean(state.configuration?.surveys) !== Boolean(next.surveys);
  const changed = state.identity !== next.distinctId;
  if (changed) suspendAnalytics();
  if (state.sdk) state.sdk.configure(next, changed, surveysChanged);
  else acceptAnalytics(next, changed);
}

function send(event: string, properties?: Record<string, unknown>) {
  if (!state.configuration?.enabled || state.sdk?.capture(event, properties)) return;
  if (state.pending.length < 64)
    state.pending.push({
      generation: state.generation,
      account: requestAccountVersion(),
      event,
      timestamp: Date.now(),
      properties,
    });
}

export function captureAnalytics<Event extends keyof AnalyticsEvents>(
  event: Event,
  ...args: AnalyticsEvents[Event] extends undefined ? [] : [AnalyticsEvents[Event]]
) {
  captureEvent(event, args[0]);
}

export function captureEvent(
  event: keyof AnalyticsEvents,
  properties?: AnalyticsEvents[keyof AnalyticsEvents],
) {
  try {
    feedbackActivity.record(event, properties);
    send(event, properties as Record<string, unknown> | undefined);
  } catch {}
}

export function analyticsForCurrentSession(): typeof captureAnalytics {
  const current = state.generation;
  const account = requestAccountVersion();
  return (event, ...args) => {
    if (current === state.generation && account === requestAccountVersion())
      captureAnalytics(event, ...args);
  };
}

export function capturePageview(path: string) {
  const route = analyticsRoute(path);
  feedbackActivity.record('screen', { screen: route });
  if (!state.configuration?.enabled) return;
  try {
    state.sdk?.opened(route);
  } catch {}
  if (route === state.lastPage) return;
  state.lastPage = route;
  try {
    send('$pageview', { route });
  } catch {}
}
