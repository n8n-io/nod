import assert from 'node:assert/strict';
import test from 'node:test';
import { decide } from './ui-evidence.mjs';

const ui = ['src/server/thread.ts', 'src/web/features/chat/index.tsx'];
const attachment =
  'https://github.com/user-attachments/assets/0f8fad5b-d9cb-469f-a165-70867728950e';

test('only a pull request that changes UI files needs evidence', () => {
  const other = [
    'src/server/thread.ts',
    'docs/src/content/docs/use/chat.md',
    'desktop/main/app.mjs',
  ];
  assert.equal(decide(other, '').state, 'success');
  assert.equal(decide(ui, null).state, 'failure');
  assert.equal(decide(['desktop/ui/setup.tsx'], 'Tidies the setup window.').state, 'failure');
  assert.deepEqual(decide(ui, '').ui, ['src/web/features/chat/index.tsx']);
});

test('a screenshot, a video or a stated reason passes, and look-alikes do not', () => {
  const state = (body) => decide(ui, body).state;
  assert.equal(state(`<img width="640" alt="Chat" src="${attachment}" />`), 'success');
  assert.equal(state(`## Summary\n\nAdds a filter.\n\n${attachment}\n`), 'success');
  assert.equal(state('![Filter](https://example.com/captures/filter.PNG)'), 'success');
  assert.equal(state('Video: https://example.com/captures/filter.mp4?raw=1'), 'success');
  assert.equal(state('- **No visual change:** moves the hook into its own file'), 'success');
  assert.equal(state('No visual change:'), 'failure');
  assert.equal(state('There is no visual change here.'), 'failure');
  assert.equal(
    state(`<!-- Add ${attachment} or a line "No visual change: <reason>". -->\n\nAdds a filter.`),
    'failure',
  );
  assert.equal(state(`Adds a filter.\n<!-- ${attachment}`), 'failure');
  assert.equal(
    state('<img src="https://example.com/buttons/review.svg" height="10" alt="Review" />'),
    'failure',
  );
  assert.equal(state('See https://example.com/files/capture.png.html for the plan.'), 'failure');
});
