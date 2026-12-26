import { resolve } from 'node:path';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig(process.env);
const app = await createApp(config, resolve(import.meta.dirname, '../dist'));

app.server.listen(config.port, () => {
  console.log(`MoriTV is on http://localhost:${config.port}`);
  if (!process.env.SECRET) console.warn('SECRET is not set: bans will not survive a restart.');
  if (!config.adminToken) console.warn('ADMIN_TOKEN is not set: the admin API is off.');
  if (!config.turnUrls.length) console.warn('No TURN server: some calls will not connect.');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    setTimeout(() => process.exit(0), 3_000).unref();
    void app.close().then(() => process.exit(0));
  });
}
