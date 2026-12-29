import type { ModelFailure, RuntimeContext, RuntimeResult } from '../ports/agent.ts';
import type { Presentation } from '../shared/presentation.ts';

export interface TurnState {
  scheduledReadFailure: string | undefined;
  appReadFailure: string | undefined;
  appSearchFailure: string | undefined;
  fallbackSucceeded: boolean;
  actedOutside: boolean;
  scheduleCompleted: boolean;
  checkInBlocked: boolean;
  owed: string[];
  lastNote: string;
  reported: boolean;
  taskRecorded: boolean;
  languageChecked: boolean;
  finalDelivered: boolean;
  taskStartRevision: number | undefined;
  browsed: boolean;
  status: RuntimeResult['status'];
  waitingForUser: boolean;
  waitingFor: RuntimeResult['waitingFor'];
  waitingMessage: string | undefined;
  answerChoices: RuntimeResult['answerChoices'];
  stopped: boolean;
  modelError: string | undefined;
  contextExhausted: boolean;
  modelFailure: ModelFailure | undefined;
  modelIncomplete: 'output' | 'context' | undefined;
  appReadSucceeded: boolean;
  appActed: boolean;
  completed: boolean;
  lastReply: string;
  lastReplyTo: string | null | undefined;
  lastPresentation: string;
  fallbackNoted: string | undefined;
  checkInSpent: number;
  checkInPlan: number;
  checkInStrikes: number;
  checkInStopped: boolean;
  pendingReplies: Promise<void>;
  streamId: string | undefined;
  bufferedText: string;
  streamedText: string;
  streamSubmitted: boolean;
  speakNext: boolean;
  owedRefused: boolean;
  spoke: boolean;
  waitingReplyTo: string | undefined;
  waitingPresentation: Presentation | undefined;
  answered: boolean;
  requestRevision: number;
  finalText: string;
  scheduleObserved: boolean;
  screened: boolean;
  unreadRefused: number;
  handoffBrowserId: string | undefined;
  compactedDuringTurn: boolean;
  silenced: boolean;
  quietSends: number;
  heldMarker: boolean;
  heldText: string;
  acknowledged: boolean;
}

export function turnState(context: Pick<RuntimeContext, 'checkIn' | 'taskContext'>): TurnState {
  return {
    scheduledReadFailure: undefined,
    appReadFailure: undefined,
    appSearchFailure: undefined,
    fallbackSucceeded: false,
    actedOutside: false,
    scheduleCompleted: false,
    checkInBlocked: false,
    owed: [],
    lastNote: '',
    reported: false,
    taskRecorded: false,
    languageChecked: false,
    finalDelivered: false,
    taskStartRevision: undefined,
    browsed: false,
    status: 'succeeded',
    waitingForUser: false,
    waitingFor: undefined,
    waitingMessage: undefined,
    answerChoices: undefined,
    stopped: false,
    modelError: undefined,
    contextExhausted: false,
    modelFailure: undefined,
    modelIncomplete: undefined,
    appReadSucceeded: false,
    appActed: false,
    completed: false,
    lastReply: '',
    lastReplyTo: undefined,
    lastPresentation: '',
    fallbackNoted: undefined,
    checkInSpent: context.checkIn?.spentUsd ?? 0,
    checkInPlan: context.checkIn?.planUsd ?? 0,
    checkInStrikes: 0,
    checkInStopped: false,
    pendingReplies: Promise.resolve(),
    streamId: undefined,
    bufferedText: '',
    streamedText: '',
    streamSubmitted: false,
    speakNext: !context.taskContext,
    owedRefused: false,
    spoke: false,
    waitingReplyTo: undefined,
    waitingPresentation: undefined,
    answered: false,
    requestRevision: 0,
    finalText: '',
    scheduleObserved: false,
    screened: false,
    unreadRefused: -1,
    handoffBrowserId: undefined,
    compactedDuringTurn: false,
    silenced: false,
    quietSends: 0,
    heldMarker: false,
    heldText: '',
    acknowledged: false,
  };
}
