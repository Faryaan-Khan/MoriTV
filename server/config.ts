import { randomBytes } from 'node:crypto';

export interface Config {
  port: number;
  dataDir: string;
  /** Signs device tokens and hashes IP addresses. */
  secret: string;
  adminToken: string;
  /** Extra origins allowed to open a WebSocket. The server's own host is always allowed. */
  allowedOrigins: string[];
  /** Header holding the client IP, and how many trusted proxies append to it. 0 = no proxy. */
  clientIpHeader: string;
  trustedProxies: number;
  stunUrls: string[];
  turnUrls: string[];
  turnSecret: string;
  /** For services that give one fixed login instead of a secret. Every visitor receives it. */
  turnLogin: { username: string; password: string } | null;
  /** Send all media through TURN so strangers never learn each other's IP address. */
  relayOnly: boolean;
  /** Different people who must report someone within a day before they are banned. */
  reportsToBan: number;
  maxConnectionsPerIp: number;
  /** The video server for group rooms and broadcasts. Null turns both off. */
  livekit: { url: string; apiUrl: string; key: string; secret: string } | null;
  groupSize: number;
  /** These three put a ceiling on bandwidth, which is what a video server costs most of. */
  maxGroupRooms: number;
  maxBroadcasts: number;
  maxViewers: number;
}

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function count(name: string, v: string | undefined, fallback: number): number {
  const n = v ? Number(v) : fallback;
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, got "${v}"`);
  return n;
}

function turnLogin(env: Record<string, string | undefined>): Config['turnLogin'] {
  const [username, password] = [env.TURN_USERNAME, env.TURN_PASSWORD];
  if (!username && !password) return null;
  if (!username || !password) throw new Error('TURN_USERNAME and TURN_PASSWORD go together');
  if (env.TURN_SECRET) throw new Error('Set TURN_SECRET or TURN_USERNAME, not both');
  return { username, password };
}

function livekit(env: Record<string, string | undefined>): Config['livekit'] {
  const url = env.LIVEKIT_URL;
  if (!url) return null;
  if (!/^wss?:\/\//.test(url) || !URL.canParse(url)) {
    throw new Error('LIVEKIT_URL must start with wss:// (or ws:// on your own machine)');
  }
  const [key, secret] = [env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET];
  if (!key || !secret) throw new Error('LIVEKIT_URL needs LIVEKIT_API_KEY and LIVEKIT_API_SECRET');
  return {
    url,
    apiUrl: (env.LIVEKIT_API_URL || url.replace(/^ws/, 'http')).replace(/\/+$/, ''),
    key,
    secret,
  };
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const turnUrls = list(env.TURN_URLS);
  const turnSecret = env.TURN_SECRET ?? '';
  const login = turnLogin(env);
  const relayOnly = env.RELAY_ONLY === 'true';

  if (env.NODE_ENV === 'production' && (env.SECRET ?? '').length < 32) {
    throw new Error('SECRET must be set to at least 32 characters in production');
  }
  if (env.ADMIN_TOKEN && env.ADMIN_TOKEN.length < 32) {
    throw new Error('ADMIN_TOKEN must be at least 32 characters');
  }
  if (turnUrls.length && !turnSecret && !login) {
    throw new Error('TURN_URLS needs TURN_SECRET, or TURN_USERNAME and TURN_PASSWORD');
  }
  if (relayOnly && !turnUrls.length) throw new Error('RELAY_ONLY needs TURN_URLS');

  return {
    port: count('PORT', env.PORT, 3000),
    dataDir: env.DATA_DIR ?? 'data',
    secret: env.SECRET || randomBytes(32).toString('hex'),
    adminToken: env.ADMIN_TOKEN ?? '',
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    clientIpHeader: (env.CLIENT_IP_HEADER ?? 'x-forwarded-for').toLowerCase(),
    trustedProxies: count('TRUSTED_PROXIES', env.TRUSTED_PROXIES, 0),
    stunUrls: env.STUN_URLS === undefined ? ['stun:stun.l.google.com:19302'] : list(env.STUN_URLS),
    turnUrls,
    turnSecret,
    turnLogin: login,
    relayOnly,
    reportsToBan: Math.max(1, count('REPORTS_TO_BAN', env.REPORTS_TO_BAN, 3)),
    maxConnectionsPerIp: Math.max(
      1,
      count('MAX_CONNECTIONS_PER_IP', env.MAX_CONNECTIONS_PER_IP, 50),
    ),
    livekit: livekit(env),
    groupSize: Math.max(2, count('GROUP_SIZE', env.GROUP_SIZE, 6)),
    maxGroupRooms: count('MAX_GROUP_ROOMS', env.MAX_GROUP_ROOMS, 4),
    maxBroadcasts: count('MAX_BROADCASTS', env.MAX_BROADCASTS, 1),
    maxViewers: count('MAX_VIEWERS', env.MAX_VIEWERS, 100),
  };
}
