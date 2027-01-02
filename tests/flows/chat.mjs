export default {
  title: 'Send a message and read the reply',
  expected: 'Nod replies in the chat, and the reply is still there after a reload.',
  steps: {
    'Send a message': async ({ send, see }) => {
      await send('hello from a saved flow');
      await see('Scripted reply to: hello from a saved flow');
    },
    'Reload the app': async ({ nod, see }) => {
      await nod('reload');
      await see('Scripted reply to: hello from a saved flow');
    },
  },
};
