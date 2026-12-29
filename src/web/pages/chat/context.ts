import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { QuestionAnswer } from '../../../shared/answer-choices';
import type { AppState, Artifact, Message } from '../../../shared/contracts';
import type { ImagePreview } from '../../components/attachment-images';
import type { ComposerHandle, ComposerSendResult } from '../../components/composer';
import type { AnalyticsProperties } from '../../lib/analytics';
import type { Bot } from '../../lib/bots';
import type { ChatReadCursor } from '../../lib/desktop-bridge';

export type HistoryPage = {
  threadId: string;
  epoch: number;
  messages: Message[];
  hasMore?: boolean;
};
export type HistoryRequest = { version: number; cursor: string; controller: AbortController };
export type HistoryReload = { epoch: number; controller: AbortController };
export type FocusTarget = { id: string; pages: number; taskId?: string };
export type UnreadVisit = {
  ownerId: string;
  threadId: string;
  chatClearedAt: string | null;
  cursor: ChatReadCursor | null;
  messages: Message[];
  hasEarlier: boolean;
};
export type OptimisticMessage = { threadId: string; message: Message; audio?: ImagePreview };
type TargetValidation = {
  capped: boolean;
  persistedIds: ReadonlySet<string>;
  confirmedTargetIds: ReadonlySet<string>;
};

export type ComposerReply = NonNullable<Message['replyTo']> & {
  answerQuestion?: true;
  from?: string;
};

type Retry = {
  id: string;
  threadId: string;
  signature: string;
  plainSignature: string;
  replyId?: string;
  retired?: boolean;
  warned?: boolean;
  recording?: File;
  body?: string;
};

export type SendOptions = {
  reply?: ComposerReply | null;
  source?: AnalyticsProperties<'chat_message_sent'>['source'];
  recording?: File;
  questionAnswer?: QuestionAnswer;
  displayText?: string;
  approvalAnswer?: { approvalId: string; approved: boolean };
  inlineError?: boolean;
  mentions?: Message['mentions'];
};

export type SendResult = ComposerSendResult & { error?: string; questionUnavailable?: true };

export type ChatContext = {
  chat?: Bot;
  state: AppState;
  threadId: string;
  aroundScope: string;
  messagesUrl: string;
  allMessages: Message[];
  persistedMessages: Message[];
  unavailableQuestions: ReadonlySet<string>;
  historyEpoch: number;
  replyTo: ComposerReply | null | undefined;
  focusTarget: FocusTarget | null;
  optimistic: OptimisticMessage[];
  composer: RefObject<ComposerHandle | null>;
  unreadPositioned: RefObject<unknown>;
  currentUnreadVisit: RefObject<unknown>;
  historyRequest: RefObject<HistoryRequest | null>;
  historyReload: RefObject<HistoryReload | null>;
  historyCursor: RefObject<string | null>;
  focusRequest: RefObject<number>;
  focusLoading: RefObject<boolean>;
  taskReply: RefObject<string | null>;
  targetValidation: RefObject<TargetValidation>;
  recordingIds: RefObject<WeakMap<File, string>>;
  retry: RefObject<Retry | null>;
  acknowledgedIds: RefObject<ReadonlySet<string>>;
  audioPreviews: RefObject<Map<string, string>>;
  sendQueue: RefObject<Promise<boolean>>;
  sendCount: RefObject<number>;
  historyVersion: RefObject<number>;
  stickToBottom: RefObject<boolean>;
  activeReplySends: RefObject<Map<string, Set<{ retired: boolean }>>>;
  clearedHistory: RefObject<{ at?: string | null }>;
  hiddenMessageIds: RefObject<ReadonlySet<string>>;
  hiddenHistory: RefObject<{ epoch: number }>;
  threadRef: RefObject<string>;
  setError(error: string): void;
  setReplyTo: Dispatch<SetStateAction<ComposerReply | null | undefined>>;
  setOptimistic: Dispatch<SetStateAction<OptimisticMessage[]>>;
  setConfirmedReplyTargets(targets: {
    threadId: string;
    epoch: number;
    ids: ReadonlySet<string>;
  }): void;
  setFailedReplyValidation(failure: { threadId: string; epoch: number; id: string }): void;
  setHistoryError(error: string): void;
  setUnreadHistory(history: { visit: UnreadVisit; messageIds: string[] }): void;
  setUnreadFailure(failure: { visit: UnreadVisit; error: string }): void;
  setFocusTarget: Dispatch<SetStateAction<FocusTarget | null>>;
  setLoadingHistory(loading: boolean): void;
  setUnavailableQuestions: Dispatch<SetStateAction<ReadonlySet<string>>>;
  releaseRead(): void;
  forgetReturn(): void;
  anchorHistoryPage(update: (current: HistoryPage) => HistoryPage): void;
  send(value: string, attachments: Artifact[], options?: SendOptions): Promise<SendResult>;
  replyNeedsValidation(id: string): boolean;
  retireReplyTarget(id: string): void;
  refresh(): Promise<void>;
};
