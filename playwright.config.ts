import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/ui',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  outputDir: '.local/playwright',
  use: { browserName: 'chromium', screenshot: 'only-on-failure' },
});
