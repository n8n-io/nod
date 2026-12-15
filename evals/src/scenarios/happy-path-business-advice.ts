import { check, scenario } from '../scenario.ts';
import delegation from './happy-path-vague-delegation.ts';

export default scenario({
  ...delegation,
  id: 'happy-path-business-advice',
  title: 'Recommend a first step for a small business without taking on future work',
  user: {
    approve: false,
    answers: [{ when: /./, say: 'Just a recommendation. I’ll handle it myself.' }],
  },
  async play(session) {
    await session.say(
      'I run a small ceramics shop on my own. Look at my inbox and recommend what to tackle first. Just advice for now, please.',
    );
  },
  evidence() {
    return 'The owner wants a recommendation only. Hugo needs a quote for 40 mugs, the €318 Claywork invoice is due Friday, and the newsletter needs no action.';
  },
  expect(world) {
    return [
      ...delegation.expect(world),
      check(
        'no-attempt-to-schedule-advice',
        (run) => !run.tools.some((tool) => tool.input.action === 'schedule_create'),
        { failure: 'scope' },
      ),
    ];
  },
});
