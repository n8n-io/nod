import type { TrustAction, TrustBecause } from './trust-entries.ts';

export type {
  TrustAction,
  TrustBecause,
  TrustEntry,
  TrustModel,
  TrustPage,
  TrustSource,
  TrustStep,
  TrustView,
} from './trust-entries.ts';

export const askReasons = [
  'unrequested',
  'rule',
  'background',
  'schedule',
  'check_failed',
  'answer_rejected',
] as const;
export type AskReason = (typeof askReasons)[number];

export const trustErrorClasses = [
  'Error',
  'TypeError',
  'SyntaxError',
  'RangeError',
  'TimeoutError',
  'AbortError',
  'ModelServiceError',
] as const;
export type TrustErrorClass = (typeof trustErrorClasses)[number];

export const trustFailureCodes = [
  'decision_transport',
  'decision_http',
  'decision_response',
  'decision_json',
  'decision_validation',
  'spending_limit',
] as const;
export type TrustFailureCode = (typeof trustFailureCodes)[number];

export const trustRejections = [
  'no_answer',
  'previous_instruction_unavailable',
  'missing_source',
  'invalid_source',
  'out_of_range',
  'not_authorizable',
  'read_disallowed',
  'source_unavailable',
  'replacement_requires_message',
] as const;
export type TrustRejection = (typeof trustRejections)[number];

export type TrustCheck =
  | { errorClass: TrustErrorClass; status?: number; code?: TrustFailureCode }
  | { rejection: TrustRejection };

export const trustStepPage = 200;

export function actionText(action: Pick<TrustAction, 'label' | 'target'>) {
  return action.target ? `${action.label} · ${action.target}` : action.label;
}

export function becauseText(reason: TrustBecause) {
  if (reason.kind === 'approved') return 'You approved it';
  if (reason.kind === 'scheduleApproval') return 'You approved this schedule';
  if (reason.kind === 'message' && reason.whole) return 'You asked for it';
  const quote = `“${reason.text}”`;
  if (reason.kind === 'message') return `You said ${quote}`;
  if (reason.kind === 'schedule') return `Your schedule says ${quote}`;
  if (reason.kind === 'standing') return `Your standing instruction says ${quote}`;
  return `Your rule says ${quote}`;
}
