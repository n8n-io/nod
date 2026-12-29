import { PostHogFeatureFlags } from 'posthog-js/lib/src/posthog-featureflags.js';
import { BrowserSurveys } from 'posthog-js/lib/src/browser-surveys.js';
import { RateLimiter } from 'posthog-js/lib/src/rate-limiter.js';
import { extendURLParams } from 'posthog-js/lib/src/request.js';
import { sendRequest } from 'posthog-js/lib/src/request-dispatch.js';
import { RequestQueue } from 'posthog-js/lib/src/request-queue.js';
import { RetryQueue } from 'posthog-js/lib/src/retry-queue.js';
import { SessionIdManager } from 'posthog-js/lib/src/sessionid.js';
import { RequestRouter } from 'posthog-js/lib/src/utils/request-router.js';
import Config from 'posthog-js/lib/src/config.js';
import 'posthog-js/lib/src/entrypoints/surveys.js';
import { STORED_PERSON_PROPERTIES_KEY } from '@posthog/browser-common/constants';
import { FeatureFlagsCommonExtension } from '@posthog/browser-common/extension-tokens';
import { isLikelyBot } from '@posthog/browser-common/utils/blocked-uas';
import { getEventProperties } from '@posthog/browser-common/utils/event-utils';
import { extend } from '@posthog/browser-common/utils/general-utils';
import { logger } from '@posthog/browser-common/utils/logger';
import {
  getSurveyInteractionProperty,
  setSurveySeenOnLocalStorage,
} from '@posthog/browser-common/utils/survey-utils';
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7';

class Persistence {
  props = {};

  get_property(name) {
    return this.props[name];
  }

  set_property(name, value) {
    this.props[name] = value;
  }

  register(values) {
    Object.assign(this.props, values);
  }

  flush() {}

  load() {}
}

function extensionClient(posthog) {
  const listen = (stop) => ({ dispose: stop });
  return {
    logger,
    library: { name: Config.LIB_NAME, version: Config.LIB_VERSION },
    groups: {},
    initialPersonProperties: {},
    kv: {
      initialize() {},
      get: (name) => posthog.persistence.props[name],
      set: (values, value) =>
        posthog.persistence.register(typeof values === 'string' ? { [values]: value } : values),
      remove: (names) => {
        for (const name of [names].flat()) delete posthog.persistence.props[name];
      },
    },
    get distinctId() {
      return posthog.persistence.props.distinct_id;
    },
    get deviceId() {
      return posthog.persistence.props.$device_id;
    },
    get session() {
      return posthog.sessionManager.checkAndGetSessionAndWindowId(true);
    },
    get canCapture() {
      return posthog.is_capturing();
    },
    get isOptedOut() {
      return !posthog.is_capturing();
    },
    get isRateLimited() {
      return posthog.rateLimiter.isClientRateLimited;
    },
    get projectToken() {
      return posthog.config.token;
    },
    getExtension: (name) =>
      name === FeatureFlagsCommonExtension ? posthog.featureFlags : undefined,
    capture: (event, properties) =>
      Boolean(posthog.capture(event, properties)) || !posthog.rateLimiter.lastEventRateLimited,
    onSession: (listener) => listen(posthog.sessionManager.onSessionId(listener)),
    onEvent: (listener) =>
      listen(
        posthog._addCaptureHook((event, { properties }) => {
          try {
            listener({ event, properties });
          } catch (error) {
            logger.error('Browser extension event listener failed', error);
          }
        }),
      ),
    onRemoteConfig: () => listen(() => {}),
    registerDynamicEventProperties: () => listen(() => {}),
    sendRequest: (path, { target = 'api', query, compression, ...init }) =>
      new Promise((resolve) => {
        posthog._send_request({
          method: init.method,
          url: posthog.requestRouter.endpointFor(target, extendURLParams(path, query ?? {})),
          data: init.body,
          headers: init.headers,
          timeout: init.timeoutMs,
          transport: init.transport,
          compression,
          timestampMode: init.sentAt,
          fireCallbackOnDrop: true,
          callback: resolve,
        });
      }),
  };
}

class PostHog {
  __loaded = false;
  __request_queue = [];
  compression = 'gzip-js';
  config = { request_headers: {} };
  _captured = new Set();

  constructor() {
    this.rateLimiter = new RateLimiter(this);
    this.requestRouter = new RequestRouter(this);
    this.featureFlags = new PostHogFeatureFlags(this);
    this.surveys = new BrowserSurveys(this);
  }

  init(token, config) {
    if (this.__loaded) return this;
    this.__loaded = true;
    this.config = {
      request_headers: {},
      on_request_error: ({ statusCode, text }) =>
        statusCode && logger.error(`Bad HTTP status: ${statusCode} ${text}`),
      feature_flag_request_timeout_ms: 3000,
      feature_flag_request_max_retries: 1,
      ...config,
      token,
    };
    this.featureFlags.updateConfig(this.config, false);
    this.persistence = new Persistence();
    this._requestQueue = new RequestQueue((request, transport) => this._send(request, transport));
    this._retryQueue = new RetryQueue(this);
    this.sessionManager = new SessionIdManager(this);
    const client = extensionClient(this);
    void this._start(this.featureFlags, client);
    void this._start(this.surveys, client);
    this._identify();
    addEventListener('pagehide', () => {
      this._unloading = true;
      this._requestQueue.unload();
      this._retryQueue.unload();
    });
    addEventListener('pageshow', () => {
      this._unloading = false;
      this._retryQueue.resume();
    });
    this.config.loaded(this);
    if (this.is_capturing()) this._requestQueue.enable();
    return this;
  }

  async _start(extension, client) {
    try {
      await extension.setup(client);
    } catch (error) {
      logger.error(`Failed to set up extension "${extension.name}"`, error);
      extension.dispose();
    }
  }

  _identify() {
    const id = uuidv7();
    this.register({ distinct_id: this.config.bootstrap.distinctID ?? id, $device_id: id });
  }

  register(values) {
    this.persistence.register(values);
  }

  set_config(config) {
    extend(this.config, config);
    this.featureFlags.updateConfig(this.config, false);
    this.surveys.loadIfEnabled();
  }

  reset({ bootstrap }) {
    this.config.bootstrap = bootstrap;
    this.featureFlags.updateConfig(this.config, false);
    this.persistence.props = {};
    this.surveys.reset();
    this.featureFlags.reset();
    this.sessionManager.resetSessionId();
    this._identify();
    this.featureFlags.reloadFeatureFlags();
  }

  _shouldDisableFlags() {
    return false;
  }

  is_capturing() {
    return !this.config.opt_out_capturing_by_default;
  }

  capture(event, properties = {}, options) {
    if (!this.__loaded || !this.is_capturing()) return;
    if (!this.config.opt_out_useragent_filter && isLikelyBot(navigator, [])) {
      if (!this._warned)
        console.warn(
          '[PostHog.js] Events are being dropped because the user agent looks like a bot. Set `opt_out_useragent_filter: true` to capture them.',
        );
      this._warned = true;
      return;
    }
    if (
      !options?.skip_client_rate_limiting &&
      this.rateLimiter.clientRateLimitContext().isRateLimited
    ) {
      logger.critical('This capture call is ignored due to client rate limiting.');
      return;
    }
    const timestamp = options?.timestamp || new Date();
    const uuid = options?.uuid ?? uuidv7();
    const session = this.sessionManager.checkAndGetSessionAndWindowId(
      false,
      timestamp.getTime(),
      true,
    );
    const { distinct_id } = this.persistence.props;
    let data = {
      uuid,
      event,
      timestamp,
      properties: extend({}, getEventProperties(), { distinct_id }, properties, {
        token: this.config.token,
        $session_id: session.sessionId,
        $window_id: session.windowId,
      }),
    };
    this._saveSurvey(event, properties);
    try {
      data = this.config.before_send(data);
    } catch (error) {
      logger.error(`Error in beforeSend function for event '${event}':`, error);
      return;
    }
    if (!data) return;
    for (const hook of this._captured) hook(data.event, data);
    const request = {
      method: 'POST',
      url: this.requestRouter.endpointFor('api', '/e/'),
      data,
      compression: 'best-available',
      timestampMode: 'capture-body',
    };
    if (options) this._send(request, this._unloading ? 'sendBeacon' : undefined);
    else this._requestQueue.enqueue(request);
    return data;
  }

  _addCaptureHook(hook) {
    this._captured.add(hook);
    return () => this._captured.delete(hook);
  }

  _saveSurvey(event, { $survey_id: id, $survey_iteration: current_iteration }) {
    const survey = { id, current_iteration };
    const ended = { 'survey sent': 'responded', 'survey dismissed': 'dismissed' }[event];
    if (ended) {
      setSurveySeenOnLocalStorage(survey);
      const name = getSurveyInteractionProperty(survey, ended);
      if (!this.persistence.props[STORED_PERSON_PROPERTIES_KEY]?.[name])
        this.featureFlags.setPersonPropertiesForFlags({ [name]: true });
    } else if (event === 'survey shown')
      this.featureFlags.setPersonPropertiesForFlags({
        $survey_last_seen_date: new Date().toISOString(),
      });
  }

  _send(request, transport) {
    this._retryQueue.retriableRequest(request, transport);
  }

  _send_request(request) {
    sendRequest(this, request);
  }

  reloadFeatureFlags() {
    this.featureFlags.reloadFeatureFlags();
  }

  onFeatureFlags(listener) {
    return this.featureFlags.onFeatureFlags(listener);
  }

  onSurveysLoaded(listener) {
    return this.surveys.onSurveysLoaded(listener);
  }

  getActiveMatchingSurveys(listener) {
    this.surveys.getActiveMatchingSurveys(listener);
  }
}

export const posthog = new PostHog();
