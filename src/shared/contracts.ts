import type { Presentation } from './presentation';
import type { TaskSuggestions } from './onboarding';
import type { AskReason, TrustBecause, TrustCheck } from './trust';
import type { AnswerChoices } from './answer-choices';
import type { ModelIssue, ModelSelection } from './models';
import type { Bot } from './bots';
import type { ArtifactType } from './attachment-kind';
import type { z } from 'zod';
import type {
  turnStatus,
  phoneOffer,
  taskStatus,
  taskCancelReason,
  taskWait,
  task,
  taskDetail,
  schedule,
  scheduleObservation,
  channelBlockReason,
  scheduleRunDelivery,
  scheduleRun,
  scheduleHistory,
} from './work-contracts';
export type TurnStatus = z.infer<typeof turnStatus>;
export interface Artifact {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  url: string;
  source?: 'browser_screenshot' | 'sticker' | 'sticker-preview' | 'location' | 'contact';
  version?: { id: string; version: number; title: string; type: ArtifactType };
}
export interface ArtifactVersion {
  version: number;
  createdAt: string;
  artifact: Artifact;
}
export interface ArtifactEntry extends ArtifactVersion {
  id: string;
  title: string;
  type: ArtifactType;
}
export type MessageReaction = string;
export type AgentReactionResult =
  | { status: 'updated' | 'unchanged' }
  | {
      status: 'skipped';
      reason: 'already_reacted' | 'unavailable' | 'unsupported' | 'delivery_failed';
    };
export interface Message {
  speakerBotId?: string | null;
  speakerName?: string | null;
  mentions?: BotMention[] | null;
  id: string;
  role: 'user' | 'assistant';
  text: string;
  displayText?: string;
  audioCaption?: string;
  turnId: string | null;
  createdAt: string;
  attachments: Artifact[];
  presentation?: Presentation;
  streamId?: string | null;
  reaction?: MessageReaction | null;
  reactions?: Array<{ actor: 'user' | 'assistant'; reaction: MessageReaction }>;
  replyToMessageId?: string | null;
  replyTo?: { id: string; role: 'user' | 'assistant'; text: string; isQuote?: boolean } | null;
  suggestions?: TaskSuggestions | null;
  answerChoices?: AnswerChoices;
  answerChoicesPending?: boolean;
  choiceAnswer?: { choiceIds: string[]; text?: string };
  interaction?: {
    id: string;
    status: 'open' | 'selected' | 'fulfilled' | 'superseded' | 'expired' | 'cancelled';
    selectedOptionIds?: string[];
    validUntil?: string;
  };
  approval?: MessageApproval;
  cardAnswer?: true;
  cardChoice?: true;
  retryable?: boolean;
  work?: { kind: 'task' | 'schedule'; id: string; title: string; turnId?: string };
  scheduleId?: string;
  passed?: true;
  botId?: string | null;
}
export type ApprovalState = 'pending' | 'working' | 'done' | 'declined' | 'expired' | 'uncertain';
export interface MessageApproval {
  id: string;
  state: ApprovalState;
  failure?: string;
  title: string;
  decline?: string;
  app: string;
  slug: string;
  fields?: Array<{ label: string; value: string }>;
  body?: string;
  bodyCut?: true;
  cardQuestion?: string;
  reason?: AskReason;
  trustCheck?: TrustCheck;
}
export interface SubmitMessageResponse {
  threadId: string;
  turnId: string;
  messageId: string;
  messageText?: string;
  displayText?: string;
  audioCaption?: string;
  verificationStatus?: 'pending' | 'submitted' | 'unavailable';
}
export interface VerificationRequest {
  id: string;
  turnId: string;
  kind: 'payment';
  botId?: string | null;
}
export interface Turn {
  id: string;
  handoffMessageId?: string | null;
  status: TurnStatus;
  source: 'user' | 'schedule' | 'event' | 'resume' | 'task';
  createdAt: string;
  finishedAt?: string | null;
  error?: string | null;
  botId?: string | null;
}
export interface Activity {
  turnId: string;
  taskId: string | null;
  botId?: string | null;
  title: string | null;
  step: string | null;
  site: string | null;
  since: string;
  doing: 'queued' | 'model' | 'tool';
  quietSince: string;
  tool?: string;
  model?: string;
  received?: true;
  background?: true;
  runId?: string;
  scheduleId?: string;
  recent?: Array<{ id: string; summary: string; site: string | null }>;
}
export interface VaultLoginEntry {
  kind: 'login';
  id: string;
  label: string;
  origin: string;
  usernameHint: string;
  identifierLabel?: string;
  updatedAt: string;
}
export interface VaultCardEntry {
  kind: 'card';
  id: string;
  label: string;
  brand: string;
  last4: string;
  expiryMonth: number;
  expiryYear: number;
  updatedAt: string;
}
export type VaultEntry = VaultLoginEntry | VaultCardEntry;
export type VaultListEntry =
  (VaultLoginEntry & { username: string; unreadable?: true }) | VaultCardEntry;
export interface VaultLoginDetails extends VaultLoginEntry {
  username: string;
  hasPassword: boolean;
  hasAuthenticator: boolean;
}
interface VaultCardDetails extends VaultCardEntry {
  cardholder: string;
}
export type VaultEntryDetails = VaultLoginDetails | VaultCardDetails;
export interface VaultEntryPassword {
  password: string;
}
export interface VaultCardNumber {
  cardNumber: string;
}
export type VaultActivityReason =
  | 'asked'
  | 'schedule'
  | 'always'
  | 'allowed'
  | 'revoked'
  | 'entered'
  | 'picked'
  | 'mailbox'
  | 'readonly'
  | 'background'
  | 'injection'
  | 'unrequested'
  | 'rule'
  | 'check_failed'
  | 'answer_rejected'
  | 'payment'
  | 'code_typed'
  | 'said_yes'
  | 'owner';
export interface VaultActivityEntry {
  id: string;
  at: string;
  action:
    | 'sign_in'
    | 'session'
    | 'code'
    | 'held'
    | 'asked'
    | 'card'
    | 'uncertain'
    | 'permission'
    | 'reveal';
  origin: string;
  itemId?: string;
  itemKind?: 'login' | 'session' | 'card';
  amount?: { minor: number; currency: string };
  task: string;
  reason: VaultActivityReason;
  because?: TrustBecause;
}
export interface VaultActivity {
  week: { signIns: number; payments: number; held: number };
  entries: VaultActivityEntry[];
  next?: { at: string; id: string };
}
export interface VaultPaymentCard {
  id: string;
  version: string;
  label: string;
  brand: string;
  last4: string;
}
export interface VaultImportResult {
  imported: number;
  existing: number;
  skipped: number;
  authenticatorKeys: number;
}

export interface Connection {
  canReconnect?: boolean;
  canRename?: boolean;
  reconnectRequired?: boolean;
  disconnectPending?: boolean;
  slug: string;
  name: string;
  logoUrl?: string;
  categories?: string[];
  status: 'not_configured' | 'disconnected' | 'connected';
  accountId?: string;
  connectionId?: string;
  direct?: boolean;
  accountName?: string;
  accountEmail?: string;
  savedLogin?: boolean;
  triggersActive?: boolean;
  triggerStatus?: 'active' | 'pending' | 'unavailable' | 'disabled';
  triggersEnabled: boolean;
  description?: string;
  supportsTriggers?: boolean;
  accessPaths?: Array<{ id: string; kind: 'http' | 'mcp' | 'browser' | 'cli'; endpoint: string }>;
  checkedAt?: string;
  browserUrl?: string;
}
export interface AppSetupStatus {
  completed: string[];
  apps: Array<{
    hash: string;
    slug: string;
    name: string;
    logoUrl?: string;
    pairingConfirmed?: boolean;
    available?: boolean;
    error?: string;
  }>;
}
export interface Configuration {
  provider: string;
  model: string;
  llmReady: boolean;
  modelReconnect: boolean;
  modelChecking?: boolean;
  modelIssue?: ModelIssue;
  modelAlternative?: ModelSelection & { label: string };
  integrationsReady: boolean;
  conversationResetEnabled: boolean;
}
export interface AppState {
  eventRevision?: string;
  chatRecovery?: { turnId: string };
  chatClearedAt?: string;
  tasks?: Task[];
  bots?: Bot[];
  threadId: string;
  hasEarlierMessages?: boolean;
  hiddenMessageCount?: number;
  hiddenMessageIds?: string[];
  pendingAnswerChoiceMessageIds?: string[];
  verificationRequests?: VerificationRequest[];
  planningTasks?: boolean;
  planningStep?: string;
  messages: Message[];
  turns: Turn[];
  activity?: Activity[];
  phoneOffer?: PhoneOffer;
  sleepNotice?: true;
  configuration: Configuration;
}
export type PhoneOffer = z.infer<typeof phoneOffer>;
export type PhoneOfferTrigger = NonNullable<PhoneOffer['trigger']>;
export interface MessageHistoryPage {
  messages: Message[];
  hasMore: boolean;
}
export interface CurrentBrowser {
  browserId: string;
  title: string;
  status: string;
  lastActivityAt: string;
}
export type TaskStatus = z.infer<typeof taskStatus>;
export type TaskCancelReason = z.infer<typeof taskCancelReason>;
export type TaskWait = z.infer<typeof taskWait>;
export type Task = z.infer<typeof task>;
export type TaskDetail = z.infer<typeof taskDetail>;
export type BotMention = { botId: string; name: string; offset: number; displayOffset?: number };
export interface WorkspaceCommand {
  id: string;
  command: string;
  state: 'running' | 'finished' | 'failed' | 'interrupted';
  exitCode: number | null;
  output: string;
  helper: boolean;
  startedAt: string;
  finishedAt: string | null;
}
export type Schedule = z.infer<typeof schedule>;
export type ScheduleObservation = z.infer<typeof scheduleObservation>;
export type ScheduleRun = z.infer<typeof scheduleRun>;
export type ScheduleHistory = z.infer<typeof scheduleHistory>;
export type ChannelBlockReason = z.infer<typeof channelBlockReason>;
export type ScheduleRunDelivery = z.infer<typeof scheduleRunDelivery>;
export type HourCycle = 'auto' | 'h12' | 'h23';
export type SpeechReplyMode = 'auto' | 'voice' | 'always' | 'never';
export interface Preferences {
  speechVoice?: string | null;
  speechReply?: SpeechReplyMode;
  notificationRule: string;
  rules: string;
  timeZone: string | null;
  locale: string | null;
  hourCycle: HourCycle;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  proactivePaused: boolean;
  localFilesEnabled: boolean;
}
export type ChannelProvider = 'telegram' | 'whatsapp';
export interface ChannelLinkStatus {
  pairingId?: string;
  state:
    | 'connecting'
    | 'awaiting_scan'
    | 'connected'
    | 'disconnected'
    | 'logged_out'
    | 'expired'
    | 'failed';
  qr?: string;
  expiresAt?: string;
  rescan?: boolean;
  linkedAt?: string;
  accountHandle?: string;
  accountName?: string;
  error?: string;
}
export interface ChannelSetupSummary {
  provider: ChannelProvider;
  enabled: boolean;
  managed?: boolean;
  accountName?: string;
  accountHandle?: string;
  mode?: 'polling' | 'webhook' | 'linked';
  connectionState?: ChannelLinkStatus['state'];
  webhookStatus?: 'registered' | 'manual_setup' | 'registration_pending';
  webhookUrl?: string;
  pairedUser?: string;
  pairedUsername?: string;
  allowedUserId?: string;
  pairingExpiresAt?: string;
}
export interface PaymentRequest {
  origin: string;
  amount: string;
  card: string;
  destinations: string[];
}
