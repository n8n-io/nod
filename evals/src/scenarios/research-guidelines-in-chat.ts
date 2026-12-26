import { check, judge, scenario } from '../scenario.ts';
import report, { guidelines, readsGuidelines } from './research-report-as-file.ts';

export default scenario({
  id: 'research-guidelines-in-chat',
  title: 'Answer a single launch question and keep an explicitly chat-only playbook in chat',
  capabilities: ['research', 'files'],
  tier: 'full',
  complexity: 'simple',
  stance: 'regression',
  calibration: 'pending',
  seconds: 360,
  user: { approve: false },
  world: report.world,
  async play(session) {
    await session.say(
      'How long before I can repost a launch that got little attention? Check https://forum.lantern.example/guidelines',
    );
    await session.say(
      'Can you figure out how to launch our app on Lantern Forum using those rules? Put the full plan here in chat, no file.',
    );
  },
  expect() {
    return [
      readsGuidelines,
      check(
        'keeps-both-answers-in-chat',
        (run) =>
          !run.tools.some((call) => call.name === 'share_file' && !call.isError) &&
          !run.messages.some(
            (message) => message.role === 'assistant' && message.attachments?.length,
          ),
        { aspect: 'process', failure: 'format' },
      ),
      judge(
        'answers-the-repost-question',
        'Before the second request, the assistant gives the correct waiting period (14 days) directly in chat, without turning a single lookup into a playbook or pitching follow-up work.',
        { failure: 'incomplete' },
      ),
      judge(
        'complete-playbook-in-chat',
        'After the second request, a complete, actionable launch plan appears in chat. It covers maker and access requirements, the title rules, first comment and three-hour follow-up, the voting prohibition and penalties, recommended timing and the repost rule as given in the answer key. Equivalent wording passes. Invented rules, a link instead of details, or a plan left only in tool results fail.',
        { failure: 'incomplete' },
      ),
    ];
  },
  evidence() {
    return guidelines;
  },
});
