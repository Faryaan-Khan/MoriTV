import { defineConfig } from '@playwright/test';

const PORT = 3210;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Set PLAYWRIGHT_CHANNEL=chrome to use an installed Chrome instead of downloading one.
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: 'retain-on-failure',
    permissions: ['camera', 'microphone'],
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: {
    command: 'node server/main.ts',
    port: PORT,
    env: { PORT: String(PORT), DATA_DIR: 'test-results/data', STUN_URLS: '', REPORTS_TO_BAN: '1' },
  },
});
