import { mkdtempSync, rmSync } from 'node:fs';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp, type App } from '../../server/app.ts';
import { loadConfig } from '../../server/config.ts';

const ADMIN_TOKEN = 'a'.repeat(32);
let dir: string;
let app: App;
let port: number;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'moritv-'));
  app = await createApp(loadConfig({ DATA_DIR: dir, ADMIN_TOKEN, TRUSTED_PROXIES: '1' }), dir);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  port = (app.server.address() as AddressInfo).port;
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true });
});

const get = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);

function open(origin: string): Promise<'open' | 'refused'> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin });
  return new Promise((resolve) => {
    ws.on('open', () => {
      ws.close();
      resolve('open');
    });
    ws.on('error', () => resolve('refused'));
  });
}

describe('WebSocket upgrades', () => {
  it('accepts its own pages and refuses other sites', async () => {
    expect(await open(`http://127.0.0.1:${port}`)).toBe('open');
    expect(await open('https://evil.example')).toBe('refused');
  });

  it('survives connections that are refused and then reset', async () => {
    // Without an error listener on the socket, this ends the process within a few tries.
    for (let i = 0; i < 50; i++) {
      await new Promise<void>((resolve) => {
        const socket = connect(port, '127.0.0.1', () => {
          socket.write(
            'GET /ws HTTP/1.1\r\nHost: x\r\nOrigin: https://evil.example\r\n' +
              'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
          );
          setImmediate(() => socket.resetAndDestroy());
        });
        socket.on('error', () => undefined);
        socket.on('close', () => resolve());
      });
    }
    expect((await get('/healthz')).status).toBe(200);
  });
});

describe('HTTP', () => {
  it.each([
    ['41.212.200.1', 'MU'],
    ['90.1.2.3', 'FR'],
    ['2a01:cb00:1:2:3:4:5:6', 'FR'],
    ['192.168.1.4', null],
  ])('tells a visitor from %s that they are in %s', async (ip, country) => {
    const res = await get('/api/stats', { headers: { 'x-forwarded-for': ip } });
    expect(await res.json()).toMatchObject({ country });
  });

  it('keeps files outside the web folder and the admin API closed', async () => {
    expect((await get('/%2e%2e%2f%2e%2e%2fetc/passwd')).status).toBe(404);
    expect((await get('/api/admin/reports')).status).toBe(401);
    const headers = { authorization: `Bearer ${ADMIN_TOKEN}` };
    expect(await (await get('/api/admin/reports', { headers })).json()).toEqual({ reports: [] });
  });
});
