import { defineConfig } from '@playwright/test';

const PORT = 3210;
export const ROOMS_PORT = 3211;
const ENV = { STUN_URLS: '', REPORTS_TO_BAN: '1' };

/** Path to livekit-server. Without it, only the one-to-one tests run. */
const livekit = process.env.LIVEKIT_BIN;

export default defineConfig({
  testDir: 'tests/e2e',
  testIgnore: livekit ? [] : ['rooms.spec.ts'],
  outputDir: 'test-results',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Set PLAYWRIGHT_CHANNEL=chrome to use an installed Chrome instead of downloading one.
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: 'retain-on-failure',
    permissions: ['camera', 'microphone', 'geolocation'],
    geolocation: { latitude: -20.316, longitude: 57.525 }, // Curepipe
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
  },
  webServer: [
    {
      command: 'node server/main.ts',
      port: PORT,
      env: { PORT: String(PORT), ...ENV, DATA_DIR: 'test-results/data' },
    },
    // Rooms get a server of their own, because a ban in one test file would reach the other.
    ...(livekit
      ? [
          { command: `${livekit} --config tests/e2e/livekit.yaml`, port: 7890 },
          {
            command: 'node server/main.ts',
            port: ROOMS_PORT,
            env: {
              PORT: String(ROOMS_PORT),
              ...ENV,
              DATA_DIR: 'test-results/rooms-data',
              LIVEKIT_URL: 'ws://localhost:7890',
              LIVEKIT_API_KEY: 'testkey',
              LIVEKIT_API_SECRET: 'test-secret-that-is-long-enough-for-livekit',
            },
          },
        ]
      : []),
  ],
});
