import { createAddedSkills } from './added-skills.ts';
import { createCommunication } from './communication.ts';
import { ownerId, dataRoot, desktopMode } from './config.ts';
import { pool } from './db.ts';
import { refresh } from './events.ts';
import { createLearnedSkills } from './learned-skills.ts';
import { createMemoryLearning } from './memory-learning.ts';
import { createMemoryRecall } from './memory-recall.ts';
import { importMemoryFile, createMemoryService } from './memory.ts';
import { createPostgresObjectStore } from './object-storage.ts';
import { createOnboardingProfile } from './onboarding-profile.ts';
import { createPhoneOffer } from './phone-offer.ts';
import { createPreferencesStore } from './preferences.ts';
import { createProcedureCurator } from './procedure-curator.ts';
import { createErrorRedactor } from './redaction.ts';
import { createSleepNotice } from './sleep-notice.ts';
import { automaticSpeechVoice, createSpeech } from './speech.ts';
import { createWritingStyleLearning } from './writing-style.ts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ApplicationServices } from './application-services.ts';

type MemoryWiringServices = Pick<
  ApplicationServices,
  | 'options'
  | 'adapters'
  | 'ledger'
  | 'captureAnalytics'
  | 'analytics'
  | 'secrets'
  | 'consumers'
  | 'getChannels'
> & {
  review: Parameters<typeof automaticSpeechVoice>[2] &
    NonNullable<Parameters<typeof createCommunication>[0]['review']>;
  curator: ReturnType<ApplicationServices['ledger']['curator']>;
  skillLibrary: { catalog: readonly { name: string }[] };
  coreSkills: readonly string[];
};

export async function createMemoryWiring(services: MemoryWiringServices) {
  const {
    options,
    adapters,
    ledger,
    captureAnalytics,
    analytics,
    secrets,
    consumers,
    getChannels,
    review,
    curator,
    skillLibrary,
    coreSkills,
  } = services;
  const speechPreferences = createPreferencesStore(pool, ownerId);
  const speechProvider = ledger.speech(adapters.speech);
  const speech = createSpeech({
    ...speechProvider,
    get configured() {
      return speechProvider.configured;
    },
    get transcriptionConfigured() {
      return speechProvider.transcriptionConfigured;
    },
    get voices() {
      return speechProvider.voices;
    },
    get defaultVoice() {
      return speechProvider.defaultVoice;
    },
    async synthesize(text, signal, report, options) {
      const voice =
        options?.voice ??
        (await speechPreferences.get()).speechVoice ??
        (await automaticSpeechVoice(speechProvider, text, review, signal));
      return speechProvider.synthesize(text, signal, report, voice ? { voice } : undefined);
    },
  });
  const memoryStore = createPostgresObjectStore({ database: pool, ownerId });
  options.starting?.('memory');
  await memoryStore.initialize();
  await importMemoryFile(memoryStore, join(dataRoot, 'objects', 'memory'));
  const memory = createMemoryService({
    pool,
    ownerId,
    store: memoryStore,
    analytics: captureAnalytics,
  });
  const onboardingProfile = createOnboardingProfile({
    memory,
    profileAnalytics: analytics.personProfileAvailable
      ? {
          enabled: () => analytics.consent(ownerId).enabled,
          version: () => analytics.consent(ownerId).version,
          submit: (profile) => analytics.setOnboardingProfileAnswers(ownerId, profile),
        }
      : undefined,
    updatesEmail:
      analytics.personProfileAvailable && adapters.onboardingEmail?.configured
        ? {
            enabled: () => analytics.consent(ownerId).enabled,
            submit: async (email, profile) => {
              const consent = analytics.consent(ownerId);
              if (!consent.enabled) return false;
              const currentConsent = () => {
                const current = analytics.consent(ownerId);
                return (
                  current.enabled &&
                  !consent.signal.aborted &&
                  current.signal === consent.signal &&
                  current.version === consent.version &&
                  current.revision === consent.revision
                );
              };
              if (profile) {
                const shared = await analytics.setOnboardingProfileProperties(
                  ownerId,
                  profile,
                  consent,
                );
                if (!shared || !currentConsent()) return false;
              }
              const consentAt = new Date().toISOString();
              const saved = await analytics.setUpdatesEmail(ownerId, email, consentAt, consent);
              if (!saved || !currentConsent()) return false;
              return adapters.onboardingEmail!.submit(
                { email, ...(profile ? { profile } : {}) },
                consent.signal,
              );
            },
          }
        : undefined,
  });
  const memoryRecall = createMemoryRecall({
    pool,
    ownerId,
    memory,
    curator: adapters.recallCurator ? ledger.curator(adapters.recallCurator) : curator,
  });
  const writingStyle = createWritingStyleLearning({ memory, curator });
  const phoneOffer = createPhoneOffer({
    pool,
    ownerId,
    channels: async (client) => getChannels()?.status(client),
    refresh,
  });
  const sleepNotice = desktopMode ? createSleepNotice({ pool, ownerId, refresh }) : undefined;
  const communication = createCommunication({
    pool,
    ownerId,
    review,
    preferences: async () =>
      (await memory.load()).entries
        .filter(
          (entry) =>
            entry.area === 'preferences' &&
            entry.origin === 'stated' &&
            (!entry.expires || entry.expires >= new Date().toISOString().slice(0, 10)),
        )
        .map((entry) => entry.text),
  });
  const learning = createMemoryLearning({
    pool,
    ownerId,
    memory,
    curator,
    analytics: captureAnalytics,
  });
  const builtInSkillNames = [...skillLibrary.catalog.map((skill) => skill.name), ...coreSkills];
  const addedSkills = await createAddedSkills(pool, {
    ownerId,
    builtIn: builtInSkillNames,
    learnedNames: async () => (await memory.load()).skills.map((skill) => skill.name),
    analytics: captureAnalytics,
    ...(adapters.linkPreviews?.text
      ? {
          fetchText: (url: string, signal?: AbortSignal) =>
            adapters.linkPreviews!.text!(url, signal),
        }
      : {}),
    ...(adapters.trash ? { home: adapters.localFilesHome ?? homedir() } : {}),
  });
  const learnedSkills = createLearnedSkills({
    memory,
    curator,
    builtIn: builtInSkillNames,
    redact: createErrorRedactor(secrets),
    analytics: captureAnalytics,
    added: addedSkills,
  });
  const procedureCurator = createProcedureCurator({
    pool,
    ownerId,
    memory,
    learnedSkills,
    curator,
    builtIn: builtInSkillNames,
    redact: createErrorRedactor(secrets),
    consumers,
  });
  const turnUsedSkills = new Map<string, Set<string>>();
  return {
    memoryRecall,
    phoneOffer,
    memory,
    learnedSkills,
    addedSkills,
    procedureCurator,
    speechPreferences,
    writingStyle,
    communication,
    turnUsedSkills,
    speech,
    learning,
    onboardingProfile,
    sleepNotice,
  };
}
