import type { CaptureResult, PostHog } from 'posthog-js';
import { posthogConfig, type AnalyticsConfiguration } from '../../shared/analytics';
import { modelProviders } from '../../shared/models';
import {
  onboardingSteps,
  profileCompanySizes,
  profileScopes,
  profileWhoFor,
} from '../../shared/onboarding';
import { desktopAppOpeningAvailable } from './desktop-bridge';
import {
  acceptAnalytics,
  analyticsState as state,
  configureAnalytics,
  requestNativeOpening,
  type AnalyticsEvents,
} from './analytics';
import { analyticsHost, analyticsRoute, sanitizedAnalyticsUrl } from './analytics-privacy';
import { api, requestAccountVersion } from './api';

const roles = ['assistant', 'user'];
const booleans = [true, false];
const presentationKinds = [
  'image',
  'map',
  'flights',
  'seats',
  'booking',
  'chart',
  'apps',
  'diagram',
  'items',
  'schedule',
  'facts',
  'compare',
  'draft',
  'pass',
];
const scheduleNoticeKinds = [
  'failed_model',
  'failed_usage',
  'failed_offline',
  'failed_other',
  'ran_late',
  'ran_after_skips',
];
const sleepNoticeSettings = ['off', 'on', 'unknown'];
const artifactKinds = [
  'image',
  'sticker',
  'audio',
  'video',
  'pdf',
  'markdown',
  'html',
  'csv',
  'spreadsheet',
  'document',
  'presentation',
  'archive',
  'n8n-workflow',
  'text',
  'file',
];
const eventProperties: Record<keyof AnalyticsEvents, Record<string, readonly unknown[]>> = {
  app_opened: {
    entry: ['native_setup', 'app_ui'],
    server_connection_telemetry_available: [true],
    login_item: ['registered', 'not_registered', 'unknown'],
    since_boot: ['under_5m', 'under_1h', 'over_1h'],
  },
  login_item_observed: { login_item: ['registered', 'not_registered'] },
  onboarding_step_viewed: {
    step: onboardingSteps,
    direction: ['forward', 'back'],
  },
  onboarding_step_skipped: { step: ['email', 'notifications'] },
  onboarding_profile_answered: {
    scope: [...profileScopes.map((option) => option.id), 'skipped'],
    role_owner: booleans,
    role_freelance: booleans,
    role_agency: booleans,
    role_engineering: booleans,
    role_product: booleans,
    role_gtm: booleans,
    role_manager: booleans,
    role_student: booleans,
    role_not_working: booleans,
    role_other: booleans,
    who_for: [...profileWhoFor.map((option) => option.id), 'skipped', 'not_asked'],
    company_size: [...profileCompanySizes.map((option) => option.id), 'skipped', 'not_asked'],
    job_email: booleans,
    job_calendar: booleans,
    job_meetings: booleans,
    job_errands: booleans,
    job_research: booleans,
    job_routines: booleans,
    job_other: booleans,
  },
  onboarding_community_opened: { channel: ['discord', 'forum'] },
  onboarding_updates_email_submitted: {},
  local_setting_changed: {
    setting: [
      'theme',
      'launch_at_login',
      'keep_awake',
      'desktop_notifications',
      'notification_sound',
      'browser_notifications',
    ],
    value: ['light', 'dark', 'system', 'enabled', 'disabled', 'dismissed'],
  },
  notification_opened: { kind: ['reply'] },
  app_connection_completed: { entry: ['apps', 'chat', 'onboarding', 'manage', 'suggestions'] },
  app_connection_chat_requested: {},
  presentation_viewed: { kind: presentationKinds },
  presentation_action: {
    kind: presentationKinds,
    action: ['open', 'copy', 'pass'],
    location: ['message', 'drawer'],
  },
  schedule_notice_viewed: { kind: scheduleNoticeKinds },
  schedule_notice_action: {
    kind: scheduleNoticeKinds,
    action: ['run_now', 'models', 'usage', 'server'],
  },
  answer_choices_viewed: { multiple: [true, false], option_count: [1, 2, 3, 4, 5, 6] },
  answer_choices_selected: {
    multiple: [true, false],
    option_count: [1, 2, 3, 4, 5, 6],
    selected_count: [1, 2, 3, 4, 5, 6],
  },
  phone_offer_viewed: { path: ['chat', 'form'], trigger: ['schedule', 'first_answer'] },
  phone_offer_answered: {
    choice: ['telegram', 'whatsapp', 'not_now'],
    path: ['chat', 'form'],
    trigger: ['schedule', 'first_answer'],
  },
  sleep_notice_viewed: { settings: sleepNoticeSettings },
  sleep_notice_answered: { settings: sleepNoticeSettings, choice: ['turn_on', 'not_now', 'ok'] },
  bots_intro_answered: { choice: ['create', 'later', 'close'] },
  artifact_viewed: { kind: artifactKinds, location: ['message', 'drawer'] },
  artifact_action: {
    kind: artifactKinds,
    location: ['message', 'drawer', 'commands', 'composer'],
    action: [
      'copy',
      'download',
      'download_requested',
      'open',
      'print',
      'reveal',
      'reuse_requested',
    ],
  },
  settings_viewed: {
    tab: ['general', 'notifications', 'models', 'voice', 'memory', 'skills', 'computer', 'privacy'],
  },
  chat_message_sent: {
    has_attachments: [true, false],
    is_reply: [true, false],
    source: [
      'composer',
      'task_card',
      'ask_nod',
      'pass',
      'task_reply',
      'answer_choice',
      'approval_card',
    ],
    input: ['text', 'voice'],
  },
  chat_stop_requested: {},
  task_card_started: {
    kind: ['immediate', 'ongoing'],
    origin: ['learned', 'common', 'fixed', 'helper'],
    position: [0, 1, 2, 3, 4, 5],
  },
  setup_link_clicked: { setup: ['app', 'vault', 'browser'] },
  browser_handoff_action: { action: ['done', 'back', 'reload', 'expand', 'collapse'] },
  message_reaction_changed: {
    operation: ['add', 'remove', 'change'],
    reaction: ['thumbs_up', 'heart', 'joy', 'party', 'wow', 'pray', 'thumbs_down', 'other'],
    method: ['quick', 'picker', 'double_click', 'menu', 'pin'],
    role: roles,
  },
  message_action: {
    action: ['copy', 'reply'],
    role: roles,
    method: ['button', 'context_menu'],
  },
  app_connect_clicked: {
    entry: ['apps', 'chat', 'onboarding', 'manage', 'suggestions'],
    result: ['opened', 'needs_access_setup', 'channels'],
  },
  model_selected: {
    provider: [...modelProviders, 'other'],
    entry: ['settings', 'onboarding'],
    recommended: [true, false],
    source: ['picker', 'alternative'],
  },
  attachment_added: {
    method: ['picker', 'drop', 'paste'],
    kind: ['image', 'pdf', 'other'],
    count: ['1', '2-5', '6+'],
  },
  task_action: {
    action: [
      'expand',
      'stop',
      'show_in_chat',
      'open_browser',
      'show_activity',
      'show_commands',
      'reply',
    ],
  },
  tab_viewed: {
    page: ['apps'],
    tab: ['all', 'connected'],
  },
  ui_error: {
    area: ['application', 'onboarding', 'chat', 'settings', 'apps', 'models'],
    action: ['load', 'save', 'send', 'connect', 'disconnect', 'prepare', 'stop', 'render'],
  },
};

const appOpenRoutes = new Set([
  '/',
  '/onboarding',
  '/apps',
  '/channels',
  '/tasks',
  '/prepared',
  '/usage',
  '/vault',
  '/artifacts',
  '/settings',
]);

let posthog: PostHog | undefined;
let initialized = false;
let surveyIdentity: string | null | undefined;
const eventGenerations = new WeakMap<object, number>();
const guardedClients = new WeakSet<PostHog>();
const opened = new Set<string>();
const openingPending = new Set<string>();

type AnalyticsRequest = Parameters<PostHog['_send_request']>[0];

function dispatchRequest(request: AnalyticsRequest, send: (request: AnalyticsRequest) => void) {
  if (!state.configuration?.enabled) return;
  let url: URL;
  try {
    url = new URL(request.url);
    if (url.origin !== new URL(posthogConfig.host).origin) return;
  } catch {
    return;
  }
  const flags = url.pathname === '/flags/';
  const definitions = url.pathname === '/api/surveys/';
  const surveyRequest = flags || definitions;
  let data = request.data;
  if (surveyRequest) {
    if (!state.configuration.surveys) return;
    if (flags) {
      if (
        request.method !== 'POST' ||
        url.searchParams.get('only_evaluate_survey_feature_flags') !== 'true' ||
        !data ||
        Array.isArray(data) ||
        data.token !== posthogConfig.key ||
        data.distinct_id !== state.configuration.distinctId
      )
        return;
      data = { token: posthogConfig.key, distinct_id: state.configuration.distinctId };
      url.search = '?v=2&only_evaluate_survey_feature_flags=true';
    } else {
      if (request.method !== 'GET' || url.searchParams.get('token') !== posthogConfig.key) return;
      data = undefined;
      url.search = new URLSearchParams({ token: posthogConfig.key }).toString();
    }
  } else {
    const events = !data ? [] : Array.isArray(data) ? data : [data];
    if (!events.length || events.some((event) => eventGenerations.get(event) !== state.generation))
      return;
  }
  const current = state.generation;
  send({
    ...request,
    url: url.href,
    data,
    timestampMode: surveyRequest ? 'query' : request.timestampMode,
    preferSyncCompression: true,
    callback: (response) => {
      if (
        current === state.generation &&
        state.configuration?.enabled &&
        (!surveyRequest || state.configuration.surveys)
      )
        request.callback?.(response);
    },
  });
}

function guardRetryQueue(client: PostHog) {
  const queue = client._retryQueue;
  if (!queue) return;
  const send = queue.retriableRequest.bind(queue);
  queue.retriableRequest = (request, transport) =>
    dispatchRequest(request, (guarded) => send(guarded, transport));
}

export function setAnalyticsClient(client: PostHog) {
  posthog = client;
  if (!guardedClients.has(client) && client._send_request) {
    guardedClients.add(client);
    const send = client._send_request.bind(client);
    client._send_request = (request) => dispatchRequest(request, send);
  }
  if (state.configuration?.enabled) configureAnalytics(state.configuration, state.surface);
}

const sdkProperties = [
  'token',
  'distinct_id',
  '$session_id',
  '$window_id',
  '$lib',
  '$lib_version',
  '$browser',
  '$browser_version',
  '$os',
  '$os_version',
  '$device_type',
  '$screen_height',
  '$screen_width',
  '$viewport_height',
  '$viewport_width',
  '$time',
];

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const surveyId = new RegExp(`^${uuid}$`, 'i');
const surveyResponse = new RegExp(`^\\$survey_response(_\\d+|_${uuid})?$`, 'i');
const surveyEvents = ['survey shown', 'survey sent', 'survey dismissed'];

function surveyProperties(event: string, properties: Record<string, unknown>) {
  if (typeof properties.$survey_id !== 'string' || !surveyId.test(properties.$survey_id))
    return null;
  const kept: Record<string, unknown> = { $survey_id: properties.$survey_id };
  const iteration = properties.$survey_iteration;
  if (typeof iteration === 'number' && Number.isSafeInteger(iteration) && iteration >= 0)
    kept.$survey_iteration = iteration;
  const submission = properties.$survey_submission_id;
  if (typeof submission === 'string' && surveyId.test(submission))
    kept.$survey_submission_id = submission;
  if (event === 'survey dismissed' && properties.$survey_partially_completed === true)
    kept.$survey_partially_completed = true;
  if (event !== 'survey sent') return kept;
  if (typeof properties.$survey_completed === 'boolean')
    kept.$survey_completed = properties.$survey_completed;
  if (Array.isArray(properties.$survey_questions))
    kept.$survey_questions = properties.$survey_questions.flatMap((question: unknown) => {
      const { id, question: text } = (question ?? {}) as Record<string, unknown>;
      return typeof id === 'string' && surveyId.test(id) && typeof text === 'string'
        ? [{ id, question: text.slice(0, 500) }]
        : [];
    });
  for (const [key, value] of Object.entries(properties)) {
    if (!surveyResponse.test(key)) continue;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10)
      kept[key] = value;
    else if (typeof value === 'string') kept[key] = value.slice(0, 2000);
  }
  return kept;
}

function sanitizeEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event || !state.configuration?.enabled) return null;
  const allowed = eventProperties[event.event as keyof AnalyticsEvents];
  const survey = surveyEvents.includes(event.event)
    ? state.configuration.surveys
      ? surveyProperties(event.event, event.properties)
      : null
    : undefined;
  if (survey === null) return null;
  if (event.event !== '$pageview' && !allowed && !survey) return null;
  if (
    (event.event === 'answer_choices_viewed' ||
      event.event === 'answer_choices_selected' ||
      event.event === 'phone_offer_viewed' ||
      event.event === 'phone_offer_answered' ||
      event.event === 'sleep_notice_viewed' ||
      event.event === 'sleep_notice_answered' ||
      event.event === 'chat_message_sent' ||
      event.event === 'login_item_observed' ||
      event.event === 'presentation_action' ||
      event.event === 'schedule_notice_viewed' ||
      event.event === 'schedule_notice_action' ||
      event.event === 'bots_intro_answered') &&
    Object.entries(allowed).some(
      ([key, values]) =>
        !(
          (event.event === 'phone_offer_viewed' || event.event === 'phone_offer_answered') &&
          key === 'trigger' &&
          event.properties[key] === undefined
        ) && !values.includes(event.properties[key]),
    )
  )
    return null;
  const properties = Object.fromEntries(
    sdkProperties
      .filter((key) => key in event.properties)
      .map((key) => [key, event.properties[key]]),
  );
  for (const [key, values] of Object.entries(allowed ?? {}))
    if (values.includes(event.properties[key])) properties[key] = event.properties[key];
  Object.assign(properties, survey);
  const route = analyticsRoute(
    String(event.properties.route ?? state.lastPage ?? window.location.pathname),
  );
  const sanitized = {
    uuid: event.uuid,
    event: event.event,
    timestamp: event.timestamp,
    properties: {
      ...properties,
      analytics_schema: posthogConfig.schemaVersion,
      ...(state.configuration.appVersion ? { app_version: state.configuration.appVersion } : {}),
      environment: state.configuration.environment,
      surface: state.surface,
      route,
      $current_url: sanitizedAnalyticsUrl(route),
      $pathname: route,
      $host: analyticsHost,
      $process_person_profile: false,
      $geoip_disable: true,
      delivery: 'sdk',
    },
  };
  eventGenerations.set(sanitized, state.generation);
  return sanitized;
}

state.sdk = {
  suspend() {
    if (!posthog || !initialized) return;
    posthog.set_config({
      opt_out_capturing_by_default: true,
      disable_surveys: true,
      advanced_disable_feature_flags: true,
    });
    posthog.__request_queue = [];
    posthog._requestQueue?.unload();
    posthog._retryQueue?.unload();
  },
  capture(event, properties) {
    if (posthog && initialized) {
      posthog.capture(event, properties);
      return true;
    }
    if (state.pending.length >= 64) flushPending(false);
    return false;
  },
  opened(path) {
    if (posthog && initialized) captureAppOpened(path);
  },
  configure,
};

function configure(next: AnalyticsConfiguration, changed: boolean, surveysChanged: boolean) {
  if (!posthog) {
    acceptAnalytics(next, changed);
    return;
  }
  const firstInit = !initialized;
  if (initialized && changed) {
    const seen: [string, string][] = [];
    if (surveyIdentity === next.distinctId) {
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('seenSurvey_') || key === 'lastSeenSurveyDate') {
            const value = localStorage.getItem(key);
            if (value !== null) seen.push([key, value]);
          }
        }
      } catch {}
    }
    posthog.reset({
      resetDeviceID: true,
      bootstrap: next.distinctId ? { distinctID: next.distinctId, isIdentifiedID: true } : {},
    });
    try {
      for (const [key, value] of seen) localStorage.setItem(key, value);
    } catch {}
    posthog.set_config({ opt_out_capturing_by_default: false });
    posthog._retryQueue?.resume();
  }
  acceptAnalytics(next, changed);
  if (!initialized) {
    posthog.init(posthogConfig.key, {
      api_host: posthogConfig.host,
      persistence: 'memory',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_exceptions: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      rageclick: false,
      capture_performance: false,
      logs: { captureConsoleLogs: false, beforeSend: () => null },
      metrics: { network: false },
      disable_session_recording: true,
      disable_surveys: !next.surveys,
      disable_surveys_automatic_display: true,
      advanced_enable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      advanced_disable_feature_flags: !next.surveys,
      advanced_only_evaluate_survey_feature_flags: true,
      person_profiles: 'never',
      save_referrer: false,
      save_campaign_params: false,
      ip: false,
      bootstrap: next.distinctId ? { distinctID: next.distinctId, isIdentifiedID: true } : {},
      loaded: () => posthog && guardRetryQueue(posthog),
      before_send: sanitizeEvent,
      get_current_url: sanitizedAnalyticsUrl,
    });
    initialized = true;
  } else if (changed || surveysChanged) {
    posthog.set_config({
      disable_surveys: !next.surveys,
      advanced_disable_feature_flags: !next.surveys,
    });
  }
  if (firstInit || changed) surveyIdentity = next.distinctId;
  if (next.surveys && (firstInit || changed || surveysChanged)) posthog.reloadFeatureFlags();
  captureAppOpened(window.location.pathname);
  flushPending(false);
}

function deviceContext() {
  const ua = navigator.userAgent || '';
  const browser = /EdgA\//.test(ua)
    ? 'Edge'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /CriOS\//.test(ua)
        ? 'Chrome'
        : /FxiOS\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Firefox\//.test(ua)
              ? 'Firefox'
              : /Safari\//.test(ua)
                ? 'Safari'
                : 'Other';
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'Mac OS X'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Other';
  const device = /iPad|Tablet/.test(ua)
    ? 'Tablet'
    : /iPhone|iPod|Mobile/.test(ua) || /Android.*Mobile/.test(ua)
      ? 'Mobile'
      : 'Desktop';
  return {
    $lib: 'web',
    $browser: browser,
    $os: os,
    $device_type: device,
    $screen_height: window.screen?.height,
    $screen_width: window.screen?.width,
    $viewport_height: window.innerHeight,
    $viewport_width: window.innerWidth,
  };
}

function flushPending(instant: boolean) {
  if (!state.pending.length) return;
  const queued = state.pending.splice(0);
  const currentAccount = requestAccountVersion();
  const items = queued.filter(
    (item) => item.generation === state.generation && item.account === currentAccount,
  );
  if (!items.length) return;
  if (posthog && initialized) {
    for (const item of items) {
      try {
        posthog.capture(item.event, item.properties, {
          timestamp: new Date(item.timestamp),
          ...(instant ? { send_instantly: true } : {}),
        });
      } catch {}
    }
    return;
  }
  if (typeof navigator === 'undefined' || !navigator.sendBeacon) return;
  const batch = [];
  for (const item of items) {
    const sanitized = sanitizeEvent({
      uuid: crypto.randomUUID(),
      event: item.event,
      timestamp: new Date(item.timestamp),
      properties: { ...deviceContext(), ...(item.properties ?? {}) },
    });
    if (sanitized) {
      sanitized.properties.delivery = 'beacon';
      batch.push({
        event: sanitized.event,
        distinct_id: state.configuration?.distinctId ?? undefined,
        properties: sanitized.properties,
        timestamp: new Date(item.timestamp).toISOString(),
      });
    }
  }
  if (batch.length)
    navigator.sendBeacon(
      `${posthogConfig.host}/batch/`,
      JSON.stringify({ api_key: posthogConfig.key, batch }),
    );
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const flushHidden = () => {
    if (document.visibilityState === 'hidden') flushPending(true);
  };
  document.addEventListener('visibilitychange', flushHidden);
  window.addEventListener('pagehide', () => flushPending(true));
}

function captureAppOpened(path: string) {
  const id = state.configuration?.distinctId;
  const route = analyticsRoute(path);
  if (
    !state.configuration?.enabled ||
    !id ||
    state.account !== requestAccountVersion() ||
    window.opener ||
    !appOpenRoutes.has(route) ||
    opened.has(id) ||
    openingPending.has(id)
  )
    return;
  if (state.surface === 'desktop' && desktopAppOpeningAvailable()) {
    const current = state.generation;
    const account = state.account;
    openingPending.add(id);
    void requestNativeOpening(true, id)
      .then((opening) => {
        if (
          current !== state.generation ||
          account !== requestAccountVersion() ||
          state.account !== account ||
          !state.configuration?.enabled ||
          state.configuration.distinctId !== id ||
          opened.has(id)
        )
          return;
        opened.add(id);
        if (
          !opening ||
          !Number.isSafeInteger(opening.openedAt) ||
          opening.openedAt <= 0 ||
          !surveyId.test(opening.uuid)
        )
          return;
        try {
          posthog?.capture(
            'app_opened',
            {
              route: opening.entry === 'native_setup' ? '/onboarding' : route,
              entry: opening.entry,
              ...(opening.entry === 'native_setup' &&
              opening.serverConnectionTelemetryAvailable === true
                ? { server_connection_telemetry_available: true }
                : {}),
              ...(opening.entry === 'app_ui' && opening.loginItem
                ? { login_item: opening.loginItem }
                : {}),
              ...(opening.entry === 'app_ui' && opening.sinceBoot
                ? { since_boot: opening.sinceBoot }
                : {}),
            },
            {
              timestamp: new Date(opening.openedAt),
              uuid: opening.uuid,
            },
          );
        } catch {}
      })
      .catch(() => {})
      .finally(() => {
        openingPending.delete(id);
        if (current !== state.generation) captureAppOpened(window.location.pathname);
      });
    return;
  }
  opened.add(id);
  try {
    posthog?.capture('app_opened', { route, entry: 'app_ui' });
  } catch {}
}

export type AnalyticsSurveyQuestion = {
  id: string;
  text: string;
  optional: boolean;
} & ({ kind: 'rating'; scale: 3 | 5 | 7 | 10; low?: string; high?: string } | { kind: 'open' });

export type AnalyticsSurvey = {
  id: string;
  iteration: number | null;
  questions: AnalyticsSurveyQuestion[];
};

function readSurvey(value: unknown): AnalyticsSurvey | undefined {
  const survey = (value ?? {}) as Record<string, unknown>;
  if (typeof survey.id !== 'string' || !surveyId.test(survey.id)) return;
  if (!Array.isArray(survey.questions) || !survey.questions.length) return;
  const label = (text: unknown) => (typeof text === 'string' && text.trim() ? text : undefined);
  const questions = survey.questions.map((value: unknown): AnalyticsSurveyQuestion | undefined => {
    const question = (value ?? {}) as Record<string, unknown>;
    const text = label(question.question);
    if (typeof question.id !== 'string' || !surveyId.test(question.id) || !text) return;
    const base = { id: question.id, text, optional: question.optional === true };
    if (question.type === 'open') return { ...base, kind: 'open' };
    if (question.type !== 'rating' || ![3, 5, 7, 10].includes(question.scale as number)) return;
    return {
      ...base,
      kind: 'rating',
      scale: question.scale as 3 | 5 | 7 | 10,
      low: label(question.lowerBoundLabel),
      high: label(question.upperBoundLabel),
    };
  });
  if (questions.some((question) => !question)) return;
  const iteration = survey.current_iteration;
  return {
    id: survey.id,
    iteration: typeof iteration === 'number' && Number.isSafeInteger(iteration) ? iteration : null,
    questions: questions as AnalyticsSurveyQuestion[],
  };
}

export function watchAnalyticsSurvey(listener: (survey?: AnalyticsSurvey) => void) {
  const stops: (() => void)[] = [];
  let subscribed = false;
  let disposed = false;
  const check = () => {
    try {
      if (disposed) return;
      if (!posthog || !initialized || !state.configuration?.enabled || !state.configuration.surveys)
        return listener(undefined);
      if (!subscribed) {
        subscribed = true;
        stops.push(posthog.onFeatureFlags(check), posthog.onSurveysLoaded(check));
      }
      const current = state.generation;
      posthog.getActiveMatchingSurveys((surveys) => {
        if (
          disposed ||
          current !== state.generation ||
          !state.configuration?.enabled ||
          !state.configuration.surveys
        )
          return;
        const survey = surveys
          .map(readSurvey)
          .find(
            (survey) => survey && !state.configuration?.seenSurveys?.includes(surveyKey(survey)),
          );
        if (survey) listener(survey);
      });
    } catch {}
  };
  state.viewListeners.add(check);
  check();
  return () => {
    disposed = true;
    state.viewListeners.delete(check);
    for (const stop of stops) stop();
  };
}

export function surveyKey(survey: AnalyticsSurvey) {
  return survey.iteration ? `${survey.id}_${survey.iteration}` : survey.id;
}

export function captureSurvey(
  event: 'shown' | 'sent' | 'dismissed',
  survey: AnalyticsSurvey,
  response?: {
    submission: string;
    answers?: Record<string, number | string>;
    completed?: boolean;
  },
) {
  try {
    if (!state.configuration?.enabled || !state.configuration.surveys) return;
    posthog?.capture(`survey ${event}`, {
      $survey_id: survey.id,
      $survey_iteration: survey.iteration,
      ...(response && { $survey_submission_id: response.submission }),
      ...(event === 'dismissed' && response && { $survey_partially_completed: true }),
      ...(event === 'sent' &&
        response?.answers && {
          $survey_completed: response.completed === true,
          $survey_questions: survey.questions.map(({ id, text }) => ({ id, question: text })),
          ...Object.fromEntries(
            Object.entries(response.answers).map(([id, value]) => [
              `$survey_response_${id}`,
              value,
            ]),
          ),
        }),
    });
    if (event !== 'shown') return;
    const key = surveyKey(survey);
    state.configuration.seenSurveys = [...(state.configuration.seenSurveys ?? []), key];
    void api('/api/account/survey-seen', {
      method: 'POST',
      body: JSON.stringify({ survey: key }),
    }).catch(() => {});
    localStorage.setItem('lastSeenSurveyDate', new Date().toISOString());
  } catch {}
}
