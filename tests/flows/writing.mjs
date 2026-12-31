import assert from 'node:assert/strict';

const editor = '.composer-editor';
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const addressFocused = "document.activeElement.ariaLabel === 'Link URL'";
const draftFocused = `document.activeElement.matches('${editor}')`;
const selectReply = () => {
  const text = [...document.querySelectorAll('[role=log] article p')].at(-1).firstChild;
  getSelection().setBaseAndExtent(text, 0, text, 8);
  for (const type of ['pointerup', 'mouseup'])
    text.parentElement.dispatchEvent(new PointerEvent(type, { bubbles: true }));
};

export default {
  title: 'Link words in a draft and quote a reply',
  expected:
    'The address field takes the keyboard as soon as it opens. The quote button goes away on scroll.',
  steps: {
    'Link the draft from the toolbar': async ({ nod, click }) => {
      await nod('find', 'role', 'textbox', 'fill', 'Read the plan', '--name', 'Message Nod');
      await nod('press', `${mod}+a`);
      await nod('wait', '.editor-format-bar');
      await click('Link');
      await nod('wait', '--fn', addressFocused);
      await nod('keyboard', 'type', 'https://example.com/plan');
      await nod('press', 'Enter');
      await nod('wait', `${editor} a[href="https://example.com/plan"]`);
      await nod('wait', '--fn', draftFocused);
    },
    'Leave the address field with Escape': async ({ nod }) => {
      await nod('press', `${mod}+a`);
      await nod('press', `${mod}+k`);
      await nod('wait', '--fn', addressFocused);
      await nod('press', 'Escape');
      await nod('wait', '--fn', draftFocused);
    },
    'Hide the quote button on scroll': async ({ nod, send, see }) => {
      await send('quote me');
      await see('Scripted reply to: quote me');
      await nod('eval', `(${selectReply})()`);
      await nod('wait', '.selection-reply');
      await nod('eval', "document.querySelector('[role=log]').dispatchEvent(new Event('scroll'))");
      await nod('wait', '.selection-reply', '--state', 'hidden');
    },
    'Quote the selection': async ({ nod, click, rows, see }) => {
      await nod('eval', `(${selectReply})()`);
      await click('Reply to selection');
      await nod('wait', '--fn', draftFocused);
      await nod('keyboard', 'type', 'thanks');
      await nod('press', 'Enter');
      await see('Scripted reply to: thanks');
      assert.deepEqual(
        await rows(
          "SELECT reply_quote FROM messages WHERE role = 'user' ORDER BY created_at DESC LIMIT 1",
        ),
        [{ reply_quote: 'Scripted' }],
      );
    },
  },
};
