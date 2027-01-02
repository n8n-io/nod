import { StringDecoder } from 'node:string_decoder';

function parse(text, token) {
  return JSON.parse(text, (name, value) => {
    if (
      /token|password|secret|authorization|cookie|apiKey|ownerKey|keyEnding|ciphertext|credential|pairingUrl|webhookUrl|browserUrl|accessPaths|^(__proto__|args|path|qr|key|endpoint|headers|privateKey)$/i.test(
        name,
      )
    )
      return undefined;
    return typeof value === 'string' ? value.replaceAll(token, '[redacted]') : value;
  });
}

const pick = (value, fields) =>
  Object.fromEntries(
    fields
      .split(' ')
      .filter((field) => Object.hasOwn(value, field))
      .map((field) => [field, value[field]]),
  );
const artifact = (file) => ({
  ...pick(file, 'id name mimeType size source version'),
  url: `/api/artifacts/${file.id}`,
});
const version = (item) => ({
  ...pick(item, 'id title type version createdAt'),
  artifact: artifact(item.artifact),
});
const task = (item) =>
  pick(
    item,
    'id title delegation doneWhen now result status question questionMessageId finishMessageId browserHandoff waitingFor nextCheck createdAt updatedAt closedAt cancelReason messageId steps stepIndex revision appliedRevision model botId work scheduleModel',
  );
const activity = (item) =>
  pick(
    item,
    'turnId taskId botId title step site since doing quietSince tool model received acknowledgedMessageId background runId scheduleId recent',
  );
const configuration = (item) => ({
  ...pick(item, 'provider model llmReady modelReconnect modelChecking integrationsReady'),
  conversationResetEnabled: false,
});
function message(item) {
  const result = pick(
    item,
    'id role text createdAt speakerBotId speakerName mentions displayText audioCaption turnId presentation streamId reaction reactions replyToMessageId replyTo suggestions answerChoices answerChoicesPending choiceAnswer interaction cardAnswer cardChoice work scheduleId passed botId snippet',
  );
  result.attachments = (item.attachments ?? []).map(artifact);
  if (item.approval)
    result.approval = pick(
      item.approval,
      'id state title decline app slug body bodyCut fields cardQuestion',
    );
  return result;
}

export function projectWeb(name, text, token, editingInstructions = false) {
  const data = parse(text, token);
  switch (name) {
    case 'account':
    case 'session':
      return {
        user: data.user && pick(data.user, 'id name email avatarUrl'),
        settings:
          data.settings &&
          pick(
            data.settings,
            'theme onboardingCompleted usageData traces teamBotsNotified teamBotsDismissed botsIntroSeen toolOutputRetentionDays',
          ),
        capabilities: { developer: false, turnTraces: false, traces: false, updatesEmail: false },
      };
    case 'configuration':
      return configuration(data);
    case 'state':
      return {
        ...pick(
          data,
          'eventRevision chatClearedAt threadId hasEarlierMessages hiddenMessageCount hiddenMessageIds pendingAnswerChoiceMessageIds planningTasks planningStep',
        ),
        configuration: configuration(data.configuration ?? {}),
        messages: data.messages.map(message),
        tasks: data.tasks?.map(task),
        bots: (data.bots ?? []).map((bot) =>
          pick(
            bot,
            'id name job instructions avatar model createdAt status question lastMessage latestReply',
          ),
        ),
        turns: (data.turns ?? []).map((turn) =>
          pick(turn, 'id status source createdAt finishedAt botId'),
        ),
        activity: data.activity?.map(activity),
        verificationRequests: [],
      };
    case 'messages/search':
    case 'messages/around/:id':
      return data.map(message);
    case 'bots/:id':
      return pick(data, editingInstructions ? 'id name avatar instructions' : 'id name avatar');
    case 'bots/:id/messages':
    case 'messages':
      return Array.isArray(data.messages)
        ? { messages: data.messages.map(message), hasMore: data.hasMore }
        : pick(data, 'threadId turnId messageId messageText displayText');
    case 'tasks':
      return data.map(task);
    case 'tasks/:id':
      return data.task
        ? {
            task: task(data.task),
            events: data.events.map((event) =>
              pick(event, 'id type summary site runId parentRunId createdAt'),
            ),
          }
        : pick(data, 'ok');
    case 'interactions/:id/select':
    case 'interactions/:id/dismiss':
    case 'messages/:id/dismiss':
      return pick(data, 'messageId status');
    case 'tasks/:id/stop':
    case 'thread/stop':
      return pick(data, 'ok');
    case 'schedules':
      return data.map((item) =>
        pick(
          item,
          'id title prompt kind cron runAt timeZone enabled needsInstruction revision nextRun lastRun activeRun baselineObservation watch model monthlyUsd runUsd botId',
        ),
      );
    case 'schedule-runs':
      return pick(data, 'runs nextCursor');
    case 'uploads':
    case 'artifacts/:id/metadata':
      return artifact(data);
    case 'uploads/renew':
      return data.map(artifact);
    case 'artifacts':
      return { artifacts: data.artifacts.map(version), next: data.next };
    case 'artifacts/:id/versions':
      return { versions: data.versions.map(version) };
    case 'preferences':
      return pick(
        data,
        'speechVoice speechReply notificationRule rules timeZone locale hourCycle quietHoursEnabled quietStart quietEnd proactivePaused localFilesEnabled',
      );
    case 'apps':
    case 'apps/catalog':
      return data.map((item) =>
        pick(
          item,
          'slug name logoUrl categories status accountId connectionId direct accountName accountEmail triggersActive triggerStatus triggersEnabled description supportsTriggers checkedAt',
        ),
      );
    case 'channels':
      return {
        channels: data.channels.map((item) =>
          pick(item, 'provider status missing available lastMessageAt ownerLinked'),
        ),
        error: null,
      };
    case 'channel-settings':
      return {
        ready: data.ready,
        channels: data.channels.map((item) =>
          pick(
            item,
            'provider enabled managed accountName accountHandle mode connectionState webhookStatus pairedUser pairedUsername allowedUserId',
          ),
        ),
      };
    case 'models':
      return {
        ...pick(
          data,
          'selection selectionChecking selectionAlternative routes backups light unpricedPreparationModel',
        ),
        connections: data.connections.map((item) =>
          pick(item, 'id provider method label status models managed'),
        ),
      };
    default:
      throw new Error('Unsupported phone response.');
  }
}

export function eventStream(token) {
  return async function* (source) {
    const decoder = new StringDecoder();
    let pending = '';
    for await (const chunk of source) {
      const lines = (pending + decoder.write(chunk)).split('\n');
      pending = lines.pop();
      if (pending.length > 1024 * 1024) throw new Error('Phone event too large.');
      for (const line of lines) {
        if (line.startsWith(':')) yield ': keepalive\n\n';
        if (!line.startsWith('data:')) continue;
        const event = parse(line.slice(5), token);
        let frame;
        if (event.type === 'refresh') frame = pick(event, 'type eventRevision');
        if (event.type === 'delta')
          frame = pick(event, 'type threadId turnId botId streamId text done');
        if (event.type === 'activity')
          frame = { type: 'activity', items: event.items.map(activity) };
        if (frame) yield `data: ${JSON.stringify(frame)}\n\n`;
      }
    }
  };
}
