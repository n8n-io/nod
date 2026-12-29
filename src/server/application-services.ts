import type { BrowserStep, RuntimeContext, RuntimeResult } from '../ports/agent.ts';
import type { VaultActivityReason } from '../shared/contracts.ts';
import type { createActivityLog } from './activity-log.ts';
import type { createActivity } from './activity.ts';
import type { AddedSkills } from './added-skills.ts';
import type { createAgentReactionService } from './agent-reactions.ts';
import type { CaptureAnalytics, createAnalytics } from './analytics.ts';
import type { createApp } from './app.ts';
import type { createApprovalTargetVerifier } from './approval-targets.ts';
import type { createApprovals } from './approvals.ts';
import type { localArtifacts } from './artifacts.ts';
import type { createBots } from './bots.ts';
import type { createChannels } from './channels.ts';
import type { createChatVerification } from './chat-verification.ts';
import type { ChromeBrowser } from './chrome-browser.ts';
import type { createCommunication } from './communication.ts';
import type { ApplicationAdapters } from './composition.ts';
import type { createComputerUse } from './computer-use.ts';
import type { createDiscoveredConnections } from './discovered-connections.ts';
import type { FailureLogSink } from './failure-log.ts';
import type { createFeedbackLog } from './feedback-log.ts';
import type { registerFeedback } from './feedback.ts';
import type { createIntegrations } from './integrations.ts';
import type { createLearnedSkills } from './learned-skills.ts';
import type { createLedger } from './ledger.ts';
import type { LocalFiles } from './local-files.ts';
import type { createMailCheck } from './mail-check.ts';
import type { createMemoryLearning } from './memory-learning.ts';
import type { createMemoryService } from './memory.ts';
import type { createOnboardingSuggestions } from './onboarding-suggestions.ts';
import type { createPayments } from './payments.ts';
import type { createPersonalService } from './personal.ts';
import type { createPhoneOffer } from './phone-offer.ts';
import type { createPreferencesStore } from './preferences.ts';
import type { createProactivity } from './proactivity.ts';
import type { environmentSecrets } from './redaction.ts';
import type { createSpeech } from './speech.ts';
import type { createTaskClassification } from './task-classification.ts';
import type { createTasks } from './tasks.ts';
import type { TurnRef, createUserMessageService, reactToAssistantMessage } from './thread.ts';
import type { createTriage } from './triage.ts';
import type { TrustBasis } from './trust-basis.ts';
import type { createTrust } from './trust.ts';
import type { ThreadDependencies } from './turn-context.ts';
import type { createVaultAccess } from './vault-access.ts';
import type { createVault } from './vault.ts';
import type { createWorkAdmission, createWorkConsumers } from './work-admission.ts';

export type ApplicationServer = Awaited<ReturnType<typeof createApp>>;

export interface ApplicationOptions {
  workers?: boolean;
  channels?: boolean;
  heartbeat?: boolean;
  rateLimit?: boolean;
  modelRefresh?: boolean;
  starting?: (step: string) => void;
}

export interface ApplicationDiagnostics {
  log?: Awaited<ReturnType<typeof createFeedbackLog>>;
  failures?: Awaited<ReturnType<typeof createFeedbackLog>>;
  failure: FailureLogSink;
}

export interface ApplicationServices {
  options: ApplicationOptions;
  diagnostics: ApplicationDiagnostics;
  adapters: ApplicationAdapters;
  alternativeModel(models: ApplicationAdapters['models']): { label: string } | undefined;
  communication: ReturnType<typeof createCommunication>;
  tasks: ReturnType<typeof createTasks>;
  captureAnalytics: CaptureAnalytics;
  ledger: ReturnType<typeof createLedger>;
  secrets: ReturnType<typeof environmentSecrets>;
  analytics: Awaited<ReturnType<typeof createAnalytics>>;
  admission: ReturnType<typeof createWorkAdmission>;
  taskClassification: ReturnType<typeof createTaskClassification>;
  proactivity: ReturnType<typeof createProactivity>;
  consumers: ReturnType<typeof createWorkConsumers>;
  artifacts: typeof localArtifacts;
  workspace: ApplicationAdapters['workspace'];
  previews: ApplicationAdapters['linkPreviews'];
  mailCheck: ReturnType<typeof createMailCheck>;
  approvals: Awaited<ReturnType<typeof createApprovals>>;
  phoneOffer: ReturnType<typeof createPhoneOffer>;
  chatVerification: Awaited<ReturnType<typeof createChatVerification>>;
  reactions: ReturnType<typeof createAgentReactionService>;
  runtime: {
    runTurn(context: RuntimeContext): Promise<RuntimeResult>;
    dispose(): void | Promise<void>;
  };
  turnUsedSkills: Map<string, Set<string>>;
  learnedSkills: ReturnType<typeof createLearnedSkills>;
  personal: ReturnType<typeof createPersonalService>;
  accountProfile: NonNullable<ThreadDependencies['accountProfile']>;
  integrations: Awaited<ReturnType<typeof createIntegrations>>;
  discovered: Awaited<ReturnType<typeof createDiscoveredConnections>>;
  memory: ReturnType<typeof createMemoryService>;
  trust: ReturnType<typeof createTrust>;
  describeModelChoice(input: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;
  browserStepArgs(request: BrowserStep): Record<string, unknown>;
  computer: ApplicationAdapters['computer'];
  speech: ReturnType<typeof createSpeech>;
  speechPreferences: ReturnType<typeof createPreferencesStore>;
  readyDrafts(): Awaited<ReturnType<typeof registerFeedback>>;
  triage: ReturnType<typeof createTriage>;
  addedSkills: AddedSkills;
  learning: ReturnType<typeof createMemoryLearning>;
  getChannels(): Awaited<ReturnType<typeof createChannels>> | undefined;
  activityLog: ReturnType<typeof createActivityLog>;
  bots: ReturnType<typeof createBots>;
  activity: ReturnType<typeof createActivity>;
  payments: Awaited<ReturnType<typeof createPayments>>;
  vault: Awaited<ReturnType<typeof createVault>>;
  permitVault(
    turn: TurnRef,
    target: { origin: string; kind: 'sign_in'; account?: string; itemId?: string },
    admit?: (asks: boolean, read?: boolean) => Promise<void>,
  ): Promise<{ reason: VaultActivityReason; basis?: TrustBasis } | { question: string }>;
  vaultAccess: Awaited<ReturnType<typeof createVaultAccess>>;
  localFiles: LocalFiles;
  computerUse: ReturnType<typeof createComputerUse>;
  chromeBrowser: ChromeBrowser;
  approvalTargets: ReturnType<typeof createApprovalTargetVerifier>;
  safeIntegrationFailure(error: unknown, limit?: number): string;
  onboardingSuggestions: ReturnType<typeof createOnboardingSuggestions>;
  stopConnectionInventory(): void;
  userMessages: ReturnType<typeof createUserMessageService>;
  reactToMessage(
    messageId: string,
    reaction: Parameters<typeof reactToAssistantMessage>[1],
    wake?: boolean,
    replyChannel?: string,
  ): ReturnType<typeof reactToAssistantMessage>;
  ownerMessageAccepted(): (channel: string) => void;
}
