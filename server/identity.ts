import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';
import type { IceServer } from '../shared/protocol.ts';
import type { Config } from './config.ts';

const hmac = (secret: string, value: string) =>
  createHmac('sha256', secret).update(value).digest('base64url');

export function safeEqual(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface Device {
  id: string;
  issuedAt: number;
}

/** A random id for this browser, signed so people cannot make up somebody else's. */
export function issueToken(secret: string, now: number): { device: Device; token: string } {
  const device = { id: randomUUID(), issuedAt: now };
  const body = `${device.id}.${now}`;
  return { device, token: `${body}.${hmac(secret, `device:${body}`)}` };
}

export function readToken(secret: string, token: string | undefined): Device | null {
  const [id, issuedAt, signature] = token?.split('.') ?? [];
  if (!id || !issuedAt || !signature) return null;
  if (!safeEqual(signature, hmac(secret, `device:${id}.${issuedAt}`))) return null;
  return { id, issuedAt: Number(issuedAt) };
}

/** Expands an IPv6 address and keeps the /64, which is what one home or phone gets. */
function ipv6Network(ip: string): string {
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array<string>(zeros).fill('0'), ...right]
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':');
}

export function clientIp(req: IncomingMessage, config: Config): string {
  let ip = req.socket.remoteAddress ?? '';
  if (config.trustedProxies > 0) {
    // Each trusted proxy appends the address it saw, so count from the right.
    // Anything further left was sent by the client and can be forged.
    const chain = String(req.headers[config.clientIpHeader] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    ip = chain.at(-config.trustedProxies) ?? chain[0] ?? ip;
  }
  ip = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  return isIPv6(ip) ? ipv6Network(ip) : ip;
}

/** IP addresses are only ever stored in this form. */
export const hashIp = (secret: string, ip: string) => hmac(secret, `ip:${ip}`).slice(0, 22);

/**
 * STUN, plus TURN: short-lived credentials in the format coturn's use-auth-secret expects, or
 * the fixed login if that is all the TURN service offers.
 */
export function iceServers(config: Config, device: string, now: number): IceServer[] {
  const servers: IceServer[] = config.stunUrls.length ? [{ urls: config.stunUrls }] : [];
  if (config.turnUrls.length && config.turnLogin) {
    const { username, password } = config.turnLogin;
    servers.push({ urls: config.turnUrls, username, credential: password });
  } else if (config.turnUrls.length) {
    const username = `${Math.floor(now / 1000) + 4 * 3600}:${device}`;
    const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
    servers.push({ urls: config.turnUrls, username, credential });
  }
  return servers;
}
