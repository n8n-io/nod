export const exceptionLevels: Record<string, 'error' | 'warning'> = {
  Error: 'error',
  AggregateError: 'error',
  EvalError: 'error',
  RangeError: 'error',
  ReferenceError: 'error',
  SyntaxError: 'error',
  TypeError: 'error',
  URIError: 'error',
  DOMException: 'error',
  AbortError: 'warning',
  TimeoutError: 'warning',
  AnthropicBadRequest: 'warning',
  ApiError: 'warning',
  BrowserActionError: 'warning',
  BrowserLockedError: 'warning',
  ChannelMediaFailure: 'warning',
  ChannelSetupFailure: 'warning',
  ConnectionError: 'warning',
  ContextLimitError: 'warning',
  DaemonCommandError: 'warning',
  DaemonTransportError: 'warning',
  DiscoveredConnectionError: 'warning',
  DiscoveredSignInRequired: 'warning',
  ElevenLabsConnectionError: 'warning',
  IntegrationCatalogAccessDenied: 'warning',
  IntegrationCatalogFailure: 'warning',
  IntegrationConnectionError: 'warning',
  IntegrationError: 'warning',
  IntegrationInboxCursorExpired: 'warning',
  IntegrationInboxTransientError: 'warning',
  IntegrationPermissionError: 'warning',
  InvalidToolCallsError: 'warning',
  MessageRejectedError: 'warning',
  MessagingAttachmentError: 'warning',
  MessagingConnectionError: 'warning',
  ModelAuthError: 'warning',
  ModelCatalogError: 'warning',
  ModelRequestError: 'warning',
  ModelServiceError: 'warning',
  ModelWorkspaceSelectionError: 'warning',
  ObjectStoreConflict: 'warning',
  ObservationCursorExpired: 'warning',
  OutputLimitError: 'warning',
  PaymentError: 'warning',
  PreparationLimitError: 'warning',
  RuntimeOutputLimitError: 'warning',
  RuntimeTimeLimitError: 'warning',
  SavedStatusError: 'warning',
  ScheduledAppReadError: 'warning',
  SpeechLanguageError: 'warning',
  SpeechProviderError: 'warning',
  SpeechSetupError: 'warning',
  StartupFeedbackError: 'warning',
  TokenRejected: 'warning',
  ToolFailureError: 'warning',
  TranscriptionLengthError: 'warning',
  VaultError: 'warning',
  VaultUseError: 'warning',
  WhatsAppUploadError: 'warning',
  WorkspaceCommandError: 'warning',
};

export const errorCodes = new Set<string>([
  ...'E2BIG EACCES EADDRGETNETWORKPARAMS EADDRINUSE EADDRNOTAVAIL EAFNOSUPPORT EAGAIN EAI_ADDRFAMILY EAI_AGAIN EAI_BADFLAGS EAI_BADHINTS EAI_CANCELED EAI_FAIL EAI_FAMILY EAI_MEMORY EAI_NODATA EAI_NONAME EAI_OVERFLOW EAI_PROTOCOL EAI_SERVICE EAI_SOCKTYPE EALREADY EBADF EBADFAMILY EBADFLAGS EBADHINTS EBADNAME EBADQUERY EBADRESP EBADSTR EBUSY ECANCELED ECANCELLED ECHARSET ECONNABORTED ECONNREFUSED ECONNRESET EDESTADDRREQ EDESTRUCTION EEXIST EFAULT EFBIG EFILE EFORMERR EFTYPE EHOSTDOWN EHOSTUNREACH EILSEQ EINTR EINVAL EIO EISCONN EISDIR ELOADIPHLPAPI ELOOP EMFILE EMLINK EMSGSIZE ENAMETOOLONG ENETDOWN ENETUNREACH ENFILE ENOBUFS ENODATA ENODEV ENOENT ENOEXEC ENOMEM ENONAME ENONET ENOPROTOOPT ENOSPC ENOSYS ENOTCONN ENOTDIR ENOTEMPTY ENOTFOUND ENOTIMP ENOTINITIALIZED ENOTSOCK ENOTSUP ENOTTY ENXIO EOF EOVERFLOW EPERM EPIPE EPROTO EPROTONOSUPPORT EPROTOTYPE ERANGE EREFUSED EREMOTEIO EROFS ESERVFAIL ESHUTDOWN ESOCKTNOSUPPORT ESPIPE ESRCH ETIMEDOUT ETIMEOUT ETXTBSY EUNATCH EXDEV UNKNOWN ABORT_ERR ERR_ASSERTION ERR_BUFFER_TOO_LARGE ERR_CHILD_PROCESS_STDIO_MAXBUFFER ERR_HTTP_HEADERS_SENT ERR_INVALID_ARG_TYPE ERR_INVALID_ARG_VALUE ERR_INVALID_RETURN_VALUE ERR_INVALID_STATE ERR_INVALID_URL ERR_IPC_CHANNEL_CLOSED ERR_METHOD_NOT_IMPLEMENTED ERR_MODULE_NOT_FOUND ERR_OPERATION_FAILED ERR_OUT_OF_RANGE ERR_SERVER_NOT_RUNNING ERR_SOCKET_CLOSED ERR_SOCKET_CONNECTION_TIMEOUT ERR_STREAM_DESTROYED ERR_STREAM_PREMATURE_CLOSE ERR_STREAM_WRITE_AFTER_END ERR_TLS_CERT_ALTNAME_INVALID ERR_UNHANDLED_ERROR ERR_USE_AFTER_CLOSE ERR_WORKER_OUT_OF_MEMORY CERT_HAS_EXPIRED CERT_NOT_YET_VALID DEPTH_ZERO_SELF_SIGNED_CERT SELF_SIGNED_CERT_IN_CHAIN UNABLE_TO_GET_ISSUER_CERT_LOCALLY UNABLE_TO_VERIFY_LEAF_SIGNATURE UND_ERR_ABORTED UND_ERR_BODY_TIMEOUT UND_ERR_CLOSED UND_ERR_CONNECT_TIMEOUT UND_ERR_DESTROYED UND_ERR_HEADERS_OVERFLOW UND_ERR_HEADERS_TIMEOUT UND_ERR_REQ_CONTENT_LENGTH_MISMATCH UND_ERR_RES_CONTENT_LENGTH_MISMATCH UND_ERR_RESPONSE_STATUS_CODE UND_ERR_SOCKET access_denied authorization_pending expired_token invalid_client invalid_grant invalid_request invalid_scope server_error slow_down temporarily_unavailable unauthorized_client unsupported_grant_type 08000 08001 08003 08004 08006 08P01 22001 22003 22P02 23502 23503 23505 23514 25P02 28000 28P01 3D000 40001 40P01 42501 42601 42703 42P01 53100 53200 53300 54000 55P03 57014 57P01 57P02 57P03 58030 XX000 XX001 XX002'.split(
    ' ',
  ),
]);

const functionPattern = /^[\w$.<>#]{1,80}$/;
const filePattern =
  /^(?:(?:src|assets)(?:\/[\w-][\w.-]*)+|node_modules\/(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)$/;

type Frame = {
  platform: 'custom';
  lang: 'javascript';
  function: string;
  filename: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
  resolved: boolean;
};

type Item = {
  type: string;
  value: string;
  mechanism: { handled: true; synthetic: false };
  stacktrace: { type: 'raw'; frames: Frame[] };
};

export type ExceptionProperties = {
  $exception_list: Item[];
  $exception_fingerprint: string;
  $exception_level: 'error' | 'warning';
  error_code?: string;
  http_status?: number;
};

const status = (value: unknown) =>
  Number.isInteger(value) && Number(value) >= 100 && Number(value) <= 599;

function fields(value: unknown, required: string[], optional: string[] = []) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
  const keys = Object.keys(value);
  if (
    required.some((key) => !keys.includes(key)) ||
    keys.some((key) => !required.includes(key) && !optional.includes(key))
  )
    return;
  return value as Record<string, unknown>;
}

const position = (value: unknown) =>
  value === undefined ||
  (Number.isInteger(value) && Number(value) > 0 && Number(value) <= 9_999_999);

function validFrame(value: unknown) {
  const frame = fields(
    value,
    ['platform', 'lang', 'function', 'filename', 'in_app', 'resolved'],
    ['lineno', 'colno'],
  );
  return Boolean(
    frame &&
    frame.platform === 'custom' &&
    frame.lang === 'javascript' &&
    typeof frame.function === 'string' &&
    functionPattern.test(frame.function) &&
    typeof frame.filename === 'string' &&
    frame.filename.length <= 200 &&
    filePattern.test(frame.filename) &&
    position(frame.lineno) &&
    position(frame.colno) &&
    typeof frame.in_app === 'boolean' &&
    typeof frame.resolved === 'boolean',
  );
}

function validItem(value: unknown, codes: readonly string[] | RegExp) {
  const item = fields(value, ['type', 'value', 'mechanism', 'stacktrace']);
  const mechanism = fields(item?.mechanism, ['handled', 'synthetic']);
  const stacktrace = fields(item?.stacktrace, ['type', 'frames']);
  return Boolean(
    item &&
    mechanism &&
    stacktrace &&
    typeof item.type === 'string' &&
    Object.hasOwn(exceptionLevels, item.type) &&
    typeof item.value === 'string' &&
    (Array.isArray(codes) ? codes.includes(item.value) : (codes as RegExp).test(item.value)) &&
    mechanism.handled === true &&
    mechanism.synthetic === false &&
    stacktrace.type === 'raw' &&
    Array.isArray(stacktrace.frames) &&
    stacktrace.frames.length <= 20 &&
    stacktrace.frames.every(validFrame),
  );
}

export function validException(
  value: unknown,
  codes: readonly string[] | RegExp,
): value is ExceptionProperties {
  const properties = fields(
    value,
    ['$exception_list', '$exception_fingerprint', '$exception_level'],
    ['error_code', 'http_status'],
  );
  const list = properties?.$exception_list;
  return Boolean(
    properties &&
    Array.isArray(list) &&
    list.length >= 1 &&
    list.length <= 4 &&
    list.every((item) => validItem(item, codes)) &&
    typeof properties.$exception_fingerprint === 'string' &&
    /^[0-9a-f]{16}$/.test(properties.$exception_fingerprint) &&
    (properties.$exception_level === 'error' || properties.$exception_level === 'warning') &&
    (properties.error_code === undefined ||
      properties.error_code === 'other' ||
      (typeof properties.error_code === 'string' && errorCodes.has(properties.error_code))) &&
    (properties.http_status === undefined || status(properties.http_status)),
  );
}

const stackLine = /^\s*(?:at (?:(.+?) \()?|(.*?)@)?(.+?):(\d+):(\d+)\)?$/;
const functionName = /^(?:async )?(?:new )?([\w$.<>#]{1,80})(?: \[as .+\])?$/;
const packageName = /.*(?:^|\/)node_modules\/((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)\//;

function location(value: string) {
  const text = value.replaceAll('\\', '/');
  if (!text.startsWith('file://')) return text;
  try {
    return decodeURI(text.slice(7)).replace(/^\/(?=[A-Za-z]:)/, '');
  } catch {
    return '';
  }
}

function stackFrames(stack: unknown, root: string) {
  const base = location(root);
  const frames: Frame[] = [];
  if (typeof stack !== 'string' || !base) return frames;
  for (const line of stack.split('\n')) {
    const match = stackLine.exec(line);
    if (!match || frames.length === 20) continue;
    const path = location(match[3]);
    if (!path.startsWith(base)) continue;
    const file = path.slice(base.length).replace(/[?#].*$/, '');
    const external = packageName.exec(file)?.[1];
    if (external) {
      const filename = `node_modules/${external}`;
      if (frames[0]?.filename !== filename)
        frames.unshift({
          platform: 'custom',
          lang: 'javascript',
          function: '<external>',
          filename,
          in_app: false,
          resolved: false,
        });
    } else if (/^(?:src|assets)(?:\/[\w-][\w.-]*)+$/.test(file))
      frames.unshift({
        platform: 'custom',
        lang: 'javascript',
        function: functionName.exec(match[1] ?? match[2] ?? '')?.[1] ?? '<anonymous>',
        filename: file,
        lineno: Number(match[4]),
        colno: Number(match[5]),
        in_app: true,
        resolved: file.startsWith('src/'),
      });
  }
  return frames;
}

function fingerprint(text: string) {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, '0');
}

function describe(error: unknown, root: string) {
  let type = 'Error';
  let frames: Frame[] = [];
  try {
    const { name, constructor, stack } = (error ?? {}) as Partial<Error>;
    type =
      [name, constructor?.name].find(
        (value) => value !== 'Error' && Object.hasOwn(exceptionLevels, value!),
      ) ?? type;
    frames = stackFrames(stack, root);
  } catch {}
  return { type, frames };
}

export function boundedException(error: unknown, code: string, root: string): ExceptionProperties {
  const chain = [describe(error, root)];
  let detail: Pick<ExceptionProperties, 'error_code' | 'http_status'> = {};
  try {
    const source = (error ?? {}) as Record<string, unknown>;
    const http = [source.status, source.statusCode].find(status);
    detail = {
      ...(typeof source.code === 'string'
        ? { error_code: errorCodes.has(source.code) ? source.code : 'other' }
        : {}),
      ...(http !== undefined ? { http_status: Number(http) } : {}),
    };
    let cause = source.cause;
    while (chain.length < 4 && typeof cause === 'object' && cause !== null) {
      chain.push(describe(cause, root));
      cause = (cause as Record<string, unknown>).cause;
    }
  } catch {}
  const top = (chain.find((item) => item.frames.some((frame) => frame.in_app)) ?? chain[0]).frames
    .filter((item) => item.in_app)
    .slice(-3);
  return {
    $exception_list: chain.map(({ type, frames }) => ({
      type,
      value: code,
      mechanism: { handled: true, synthetic: false },
      stacktrace: { type: 'raw', frames },
    })),
    $exception_fingerprint: fingerprint(
      [
        ...chain.map((item) => item.type),
        code,
        ...top.map((item) =>
          item.resolved
            ? `${item.filename}:${item.function}`
            : item.filename.replace(/-[\w-]{8}(?=\.\w+$)/, ''),
        ),
      ].join('\n'),
    ),
    $exception_level: chain.some((item) => exceptionLevels[item.type] === 'warning')
      ? 'warning'
      : 'error',
    ...detail,
  };
}

export function exceptionFields(
  properties: Record<string, unknown>,
  codes: readonly string[] | RegExp,
): ExceptionProperties | null {
  const candidate = {
    $exception_list: properties.$exception_list,
    $exception_fingerprint: properties.$exception_fingerprint,
    $exception_level: properties.$exception_level,
    ...(properties.error_code !== undefined ? { error_code: properties.error_code } : {}),
    ...(properties.http_status !== undefined ? { http_status: properties.http_status } : {}),
  };
  return validException(candidate, codes) ? candidate : null;
}

export function exceptionAllowed(sent: Map<string, number>, fingerprint: string) {
  const now = Date.now();
  for (const [seen, at] of sent) if (now - at >= 3_600_000) sent.delete(seen);
  if (now - (sent.get(fingerprint) ?? 0) < 600_000 || (!sent.has(fingerprint) && sent.size >= 30))
    return false;
  sent.set(fingerprint, now);
  return true;
}

const pageExceptions = new Map<string, number>();

export function pageException(
  error: unknown,
  source: { area: string; action: string } | string,
  root: string,
): ExceptionProperties | null {
  const properties = boundedException(
    error,
    typeof source === 'string' ? source : `${source.area}_${source.action}`,
    root,
  );
  if (
    typeof source === 'string' &&
    !properties.$exception_list.some((item) => item.stacktrace.frames.some((frame) => frame.in_app))
  )
    return null;
  return exceptionAllowed(pageExceptions, properties.$exception_fingerprint) ? properties : null;
}

export function pageExceptionFields(
  properties: Record<string, unknown>,
  ui: Record<string, readonly unknown[]>,
) {
  return exceptionFields(properties, [
    'window_error',
    'unhandled_rejection',
    ...(ui.area ?? []).flatMap((area) =>
      (ui.action ?? []).map((action) => `${String(area)}_${String(action)}`),
    ),
  ]);
}
