import assert from 'node:assert/strict';

const card = (text, presentation) =>
  `call: tools.send_message(${JSON.stringify({ text, presentation: { version: 1, sources: [], ...presentation } })})`;
const scale =
  "new DOMMatrix(getComputedStyle(document.querySelector('.diagram-canvas')).transform).a";
const resize = (width) => `document.querySelector('.diagram-scroll').style.width = '${width}'`;

export default {
  title: 'Use cards and answer a question',
  expected:
    'Copied shows for a moment, a diagram shrinks with its space, and an answer is saved once.',
  steps: {
    'Copy a code from a card': async ({ nod, send, click }) => {
      await nod('eval', 'navigator.clipboard.writeText = async (text) => (window.copied = text)');
      await send(
        card('Your order', {
          type: 'facts',
          title: 'Order',
          reference: { label: 'Order', value: 'AB-123' },
          items: [{ label: 'Total', value: '€10' }],
        }),
      );
      await nod('wait', '.card-reference-copy');
      await click('Copy Order');
      await nod('wait', '.card-reference-copy[data-copy-state]');
      await nod('wait', '--fn', "!document.querySelector('.card-reference-copy[data-copy-state]')");
      assert.equal(JSON.parse(await nod('eval', 'window.copied')), 'AB-123');
    },
    'Shrink a diagram': async ({ nod, send }) => {
      const others = ['b', 'c', 'd', 'e'];
      await send(
        card('The plan', {
          type: 'diagram',
          title: 'Plan',
          nodes: ['a', ...others].map((id) => ({ id, label: `Step ${id}` })),
          edges: others.map((to) => ({ from: 'a', to })),
        }),
      );
      await nod('wait', '.diagram-canvas');
      await nod('wait', '--fn', `${scale} > 0.5`);
      const wide = Number(await nod('eval', scale));
      await nod('eval', resize('260px'));
      await nod('wait', '--fn', `${scale} < ${wide} / 1.5`);
      await nod('eval', resize(''));
      await nod('wait', '--fn', `${scale} === ${wide}`);
    },
    'Dismiss the phone offer': async ({ nod, click }) => {
      await nod('wait', '.phone-offer');
      await click('Not now');
      await nod('wait', '.phone-offer', '--state', 'hidden');
    },
    'Answer a question': async ({ nod, send, click, see, rows }) => {
      await send(
        "call: tools.ask_user({ question: 'Which day works?', choices: [{ label: 'Friday' }, { label: 'Monday' }] })",
      );
      await nod('wait', '.answer-choice');
      await click('Monday');
      await nod('wait', '.answer-choice', '--state', 'hidden');
      await see('Scripted reply to: ');
      assert.deepEqual(
        await rows("SELECT text FROM messages WHERE role = 'user' AND text = 'Monday'"),
        [{ text: 'Monday' }],
      );
    },
  },
};
