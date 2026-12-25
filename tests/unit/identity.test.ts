import { createHmac } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/config.ts';
import { clientIp, iceServers, issueToken, readToken } from '../../server/identity.ts';

const req = (remoteAddress: string, xff?: string) =>
  ({
    socket: { remoteAddress },
    headers: xff ? { 'x-forwarded-for': xff } : {},
  }) as unknown as IncomingMessage;

describe('device tokens', () => {
  it('round-trips, and rejects forgeries', () => {
    const { device, token } = issueToken('secret', 5_000);
    expect(readToken('secret', token)).toEqual(device);
    expect(readToken('other', token)).toBeNull();
    const [, issuedAt, signature] = token.split('.');
    expect(readToken('secret', `someone-else.${issuedAt}.${signature}`)).toBeNull();
    expect(readToken('secret', `${device.id}.1.${signature}`)).toBeNull();
    expect(readToken('secret', undefined)).toBeNull();
  });
});

describe('clientIp', () => {
  const direct = loadConfig({});
  const proxied = loadConfig({ TRUSTED_PROXIES: '1' });

  it('ignores forwarded headers unless a proxy is trusted', () => {
    expect(clientIp(req('10.0.0.1', '1.2.3.4'), direct)).toBe('10.0.0.1');
  });

  it('takes the address the trusted proxy added, not the forged one before it', () => {
    expect(clientIp(req('10.0.0.1', '6.6.6.6, 1.2.3.4'), proxied)).toBe('1.2.3.4');
  });

  it('unwraps IPv4 and groups IPv6 by /64', () => {
    expect(clientIp(req('::ffff:1.2.3.4'), direct)).toBe('1.2.3.4');
    const a = clientIp(req('2c0f:f8f0:1:2:aaaa::1'), direct);
    const b = clientIp(req('2c0f:f8f0:0001:0002::9'), direct);
    expect(a).toBe('2c0f:f8f0:1:2');
    expect(b).toBe(a);
  });
});

describe('iceServers', () => {
  it('gives TURN credentials that expire', () => {
    const config = loadConfig({ TURN_URLS: 'turn:t.example', TURN_SECRET: 's', STUN_URLS: '' });
    const [turn] = iceServers(config, 'dev', 1_000_000);
    expect(turn?.username).toBe('15400:dev');
    expect(turn?.credential).toBe(createHmac('sha1', 's').update('15400:dev').digest('base64'));
  });

  it('passes on a fixed TURN login, and refuses half of one', () => {
    const env = { TURN_URLS: 'turn:t.example', STUN_URLS: '', TURN_USERNAME: 'u' };
    const config = loadConfig({ ...env, TURN_PASSWORD: 'p' });
    expect(iceServers(config, 'dev', 0)).toEqual([
      { urls: ['turn:t.example'], username: 'u', credential: 'p' },
    ]);
    expect(() => loadConfig(env)).toThrow('go together');
    expect(() => loadConfig({ ...env, TURN_PASSWORD: 'p', TURN_SECRET: 's' })).toThrow('not both');
  });
});

describe('loadConfig', () => {
  it.each([
    [{ NODE_ENV: 'production' }, /SECRET/],
    [{ ADMIN_TOKEN: 'short' }, /ADMIN_TOKEN/],
    [{ RELAY_ONLY: 'true' }, /RELAY_ONLY/],
    [{ PORT: 'abc' }, /PORT/],
  ])('refuses an unsafe or broken setup: %o', (env, error) => {
    expect(() => loadConfig(env)).toThrow(error);
  });
});
