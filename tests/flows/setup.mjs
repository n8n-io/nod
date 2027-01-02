import assert from 'node:assert/strict';

const disconnect = async () => {
  const { connections } = await (await fetch('/api/models')).json();
  for (const { id } of connections)
    await fetch(`/api/models/connections/${id}`, { method: 'DELETE' });
  location.href = '/onboarding?replay=1';
};
const ready = (label) =>
  `[...document.querySelectorAll('button:enabled')].some((button) => button.checkVisibility() && button.innerText.trim() === '${label}')`;
const providers = "!!document.querySelector('.ob-brain-card')";
const cardFits = () => {
  const card = document.querySelector('.ob-brain-card');
  return (
    !card.querySelector('[placeholder="Search providers"]') &&
    card.style.height === `${card.firstElementChild.offsetHeight}px`
  );
};

export default {
  title: 'Set up Nod and look for a model provider',
  expected: 'Enter leaves the welcome page, and the keyboard follows the provider list.',
  steps: {
    'Leave the welcome page with Enter': async ({ nod, click, see }) => {
      await nod('eval', `(${disconnect})()`);
      await see('Get started');
      await nod('press', 'Enter');
      await nod('wait', '--fn', ready('Continue without email'));
      await click('Continue without email');
      const arrived = `${providers} || ${ready('Not now')}`;
      await nod('wait', '--fn', arrived);
      while (!JSON.parse(await nod('eval', providers))) {
        await click('Not now');
        await nod('wait', '--fn', arrived);
      }
    },
    'Search all providers': async ({ nod }) => {
      await nod('wait', '.ob-brain-more');
      await nod('click', '.ob-brain-more');
      await nod('wait', '--fn', "document.activeElement.placeholder === 'Search providers'");
      await nod('keyboard', 'type', 'mistral');
      await nod('wait', '--fn', "document.querySelectorAll('.ob-brain-provider').length === 1");
    },
    'Open one and go back': async ({ nod, click }) => {
      await nod('click', '.ob-brain-provider');
      await nod('wait', '--fn', `(${cardFits})()`);
      await click('All providers');
      await nod('wait', '--fn', "document.activeElement.matches('.ob-brain-provider')");
      assert.match(await nod('eval', 'document.activeElement.innerText'), /Mistral/);
    },
  },
};
