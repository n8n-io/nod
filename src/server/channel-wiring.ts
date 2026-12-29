import { memoryFileName, memoryMarkdown } from '../shared/memory-export.ts';
import type { ApplicationServer, ApplicationServices } from './application-services.ts';
import { createChannelMedia } from './channel-media.ts';
import { createChannelSettings } from './channel-settings.ts';
import { channelReplyBot, createChannels } from './channels.ts';
import type { ApplicationAdapters } from './composition.ts';
import { ownerId } from './config.ts';
import { pool } from './db.ts';
import { events, refresh } from './events.ts';
import { lockThread, stopSignal } from './thread.ts';
import { usageFileName, usagePdf } from './usage-report.ts';

type MessagingSetup = NonNullable<ApplicationAdapters['messagingSetup']>;
type ChannelSettings = Awaited<ReturnType<typeof createChannelSettings>>;
type ChannelOptions = Parameters<typeof createChannels>[1];

function createSettings(services: ApplicationServices, setup: MessagingSetup) {
  const { adapters, analytics, captureAnalytics, getChannels } = services;
  let lastChannelObservation: { consentVersion: number; signature: string } | undefined;
  return createChannelSettings(pool, {
    ownerId,
    keyStore: adapters.keyStore,
    verifier: setup.verifier,
    managed: setup.managed,
    linkStatus: async () => {
      const channels = getChannels();
      if (!channels) throw new Error('Messaging is not ready.');
      return channels.pairing();
    },
    unlink: async () => {
      await getChannels()?.unlink();
    },
    cancelPairing: async (pairingId, restart) =>
      (await getChannels()?.cancelPairing(pairingId, restart)) ?? false,
    apply: async (environment) => {
      const channels = getChannels();
      if (!channels) throw new Error('Messaging is not ready.');
      await channels.replaceTransport(await setup.create(environment));
    },
    observed: () => {
      const consent = analytics.consent(ownerId);
      return (states) => {
        if (
          !consent.enabled ||
          consent.signal.aborted ||
          consent.version !== analytics.consent(ownerId).version
        )
          return;
        const signature = JSON.stringify(states);
        if (
          lastChannelObservation?.consentVersion === consent.version &&
          lastChannelObservation.signature === signature
        )
          return;
        for (const properties of states)
          captureAnalytics(
            { event: 'channel_connection_observed', properties },
            { consentRevision: consent.revision },
          );
        lastChannelObservation = { consentVersion: consent.version, signature };
      };
    },
  });
}

function channelOptions(
  services: ApplicationServices,
  channelSettings: ChannelSettings,
  messaging: ChannelOptions['transport'],
): ChannelOptions {
  const {
    admission,
    communication,
    artifacts,
    speech,
    adapters,
    chatVerification,
    ledger,
    approvals,
    trust,
    reactToMessage,
    activity,
    tasks,
    personal,
    userMessages,
    ownerMessageAccepted,
  } = services;
  const relayBot = (channel: string, id?: string, client: Pick<typeof pool, 'query'> = pool) =>
    channelReplyBot(client, ownerId, channel, id);
  return {
    admission,
    ownerId,
    present: communication.present,
    resolveAttachments: artifacts.readThreadArtifacts,
    media: createChannelMedia({ artifacts, speech }),
    modelConfigured: () => adapters.model.configured,
    verificationPending: async (channel) => (await chatVerification.pending(channel)).length > 0,
    attributeMediaUsage: ledger.attributeMediaUsage,
    pair: channelSettings.pair,
    transport: messaging,
    isRetirableScheduleConfirmation: approvals.isRetirableScheduleConfirmation,
    classifyRetiredReply: (reply, expired) =>
      ledger.forOwner(() => trust.classifyRetiredReply(reply, expired)),
    acceptVerification: (text, input) => chatVerification.accept(text, input),
    reacted: (messageId, reaction) => reactToMessage(messageId, reaction),
    activeThread: (client) => lockThread(client),
    activity: activity.read,
    taskCommand: tasks.chatCommand,
    commandReply: async (command) => {
      const now = new Date();
      if (command === 'usage') {
        const report = await ledger.report();
        const pdf = usagePdf(report, now);
        const name = usageFileName(now);
        return async (client, threadId) => {
          const file = threadId
            ? await artifacts.storeArtifact(pdf, name, 'application/pdf', threadId, client)
            : null;
          return {
            text: '',
            presentation: {
              kind: 'command',
              command,
              data: {
                week: report.view.week,
                month: report.view.month,
                limit: report.view.limit,
                timeZone: report.timeZone,
              },
            },
            attachments: file ? [file] : [],
          };
        };
      }
      const view = await personal.memoryView();
      const markdown = Buffer.from(memoryMarkdown(view, now));
      const name = memoryFileName(now);
      return async (client, threadId) => {
        const file = threadId
          ? await artifacts.storeArtifact(markdown, name, 'text/markdown', threadId, client)
          : null;
        return {
          text: '',
          presentation: { kind: 'command', command: 'memory', data: view },
          attachments: file ? [file] : [],
        };
      };
    },
    refresh,
    subscribe(listener) {
      const onEvent = (event: { type?: string }) => {
        if (event.type === 'refresh') listener();
      };
      events.on('event', onEvent);
      return () => {
        events.off('event', onEvent);
      };
    },
    submit: async (
      text,
      sourceId,
      client,
      channel,
      messageId,
      answer,
      replyToMessageId,
      attachments,
      onInserted,
      stopSignal,
    ) =>
      (
        await userMessages.submit(text, attachments, {
          botId: await relayBot(channel, replyToMessageId, client),
          sourceId,
          channel,
          client,
          clientMessageId: messageId,
          replyToMessageId,
          answer,
          onInserted,
          stopSignal,
        })
      ).turnId,
    stopSignal,
    messageAccepted: ownerMessageAccepted,
    answer: async (text, channel, replyToMessageId) =>
      userMessages.answer(text, {
        channel,
        replyToMessageId,
        botId: await relayBot(channel, replyToMessageId),
      }),
    acceptApproval: async (client, input) => {
      const { threadId, messageId, approvalId, approved, channel, label, stopSignal } = input;
      await userMessages.submit(label ?? (approved ? 'Approve' : 'Cancel'), [], {
        botId: await relayBot(channel, messageId, client),
        client,
        threadId,
        channel,
        replyToMessageId: messageId,
        approvalAnswer: { approvalId, approved },
        stopSignal,
      });
    },
    acceptInteraction: async (client, input) =>
      (
        await userMessages.submit(input.text, [], {
          botId: await relayBot(input.channel, input.replyToMessageId, client),
          threadId: input.threadId,
          sourceId: input.sourceId,
          channel: input.channel,
          client,
          clientMessageId: input.messageId,
          replyToMessageId: input.replyToMessageId,
          questionAnswer: { choiceIds: input.choiceIds },
          stopSignal: input.stopSignal,
        })
      ).turnId,
  };
}

export async function createChannelWiring(
  app: ApplicationServer,
  services: ApplicationServices,
  setup: MessagingSetup,
  assign: {
    channelSettings(value: ChannelSettings): void;
    channels(value: Awaited<ReturnType<typeof createChannels>>): void;
    observeChannels(value: () => Promise<void>): void;
  },
) {
  const channelSettings = await createSettings(services, setup);
  assign.channelSettings(channelSettings);
  channelSettings.registerRoutes(app);
  const messaging = await setup.create(await channelSettings.environment());
  const channels = await createChannels(pool, channelOptions(services, channelSettings, messaging));
  assign.channels(channels);
  channels.registerRoutes(app);
  await channelSettings.recover();
  const observeChannels = async () => {
    await channelSettings.status().catch(() => {});
  };
  assign.observeChannels(observeChannels);
  void observeChannels();
}
