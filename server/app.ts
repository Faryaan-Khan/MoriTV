import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Config } from './config.ts';
import { loadCountries } from './country.ts';
import { Hub } from './hub.ts';
import { clientIp, safeEqual } from './identity.ts';
import { LiveKitMedia } from './media.ts';
import { Moderation } from './moderation.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'", // the on-device video check is WebAssembly
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self' ws: wss: blob: data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(self)',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000',
};

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function serveFile(root: string, path: string, res: ServerResponse): Promise<void> {
  const file = normalize(join(root, path === '/' ? 'index.html' : path));
  if (!file.startsWith(root + sep)) return json(res, 404, { error: 'not found' });
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Vite puts a content hash in everything under /assets.
      'Cache-Control': path.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    });
    res.end(body);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

export interface App {
  server: Server;
  close(): Promise<void>;
}

export async function createApp(config: Config, webRoot: string): Promise<App> {
  const countryOf = await loadCountries();
  const moderation = new Moderation(config.dataDir, config.reportsToBan);
  const media = config.livekit && new LiveKitMedia(config.livekit);
  const hub = new Hub(config, moderation, media, countryOf);

  function admin(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const given = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (!config.adminToken || !safeEqual(given, config.adminToken)) {
      return json(res, 401, { error: 'unauthorized' });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/reports') {
      return json(res, 200, { reports: moderation.reports() });
    }
    const id = /^\/api\/admin\/reports\/([\w-]+)\/ban$/.exec(url.pathname)?.[1];
    if (id && req.method === 'PUT') {
      const hours = Number(url.searchParams.get('hours') ?? 24);
      if (!(hours > 0 && hours <= 24 * 365)) {
        return json(res, 400, { error: 'hours must be between 0 and 8760' });
      }
      const who = moderation.banFromReport(id, hours, Date.now());
      if (who) hub.kick(who.device, Date.now());
      return json(res, who ? 200 : 404, who ? { banned: who.device } : { error: 'not found' });
    }
    if (id && req.method === 'DELETE') {
      const who = moderation.unbanFromReport(id);
      return json(res, who ? 200 : 404, who ? { unbanned: who.device } : { error: 'not found' });
    }
    json(res, 404, { error: 'not found' });
  }

  const server = createServer((req, res) => {
    let url: URL;
    let path: string;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
      path = decodeURIComponent(url.pathname);
    } catch {
      return json(res, 400, { error: 'bad request' });
    }
    if (path.startsWith('/api/admin/')) return admin(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { error: 'method not allowed' });
    }
    if (path === '/healthz') return json(res, 200, { ok: true });
    if (path === '/api/stats') {
      return json(res, 200, {
        online: hub.online,
        spaces: config.livekit !== null,
        /** Of whoever is asking, so the page knows whether to ask for a region. */
        country: countryOf(clientIp(req, config)),
      });
    }
    void serveFile(webRoot, path, res);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const alive = new WeakSet<WebSocket>();

  function originAllowed(req: IncomingMessage): boolean {
    const { origin, host } = req.headers;
    if (!origin) return false;
    if (config.allowedOrigins.includes(origin)) return true;
    return URL.canParse(origin) && new URL(origin).host === host;
  }

  server.on('upgrade', (req, socket, head) => {
    // Until ws takes over, nobody else listens for errors, and an unheard one ends the process.
    const onError = () => socket.destroy();
    socket.on('error', onError);
    if (req.url !== '/ws' || !originAllowed(req)) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      socket.off('error', onError);
      const client = hub.connect(
        {
          send: (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m)),
          close: () => ws.close(1008),
        },
        clientIp(req, config),
        Date.now(),
      );
      if (!client) return ws.close(1008);
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      ws.on('message', (data, binary) => {
        if (binary) return ws.close(1003);
        hub.receive(client, data.toString(), Date.now());
      });
      ws.on('close', () => hub.disconnect(client, Date.now()));
      ws.on('error', () => ws.terminate());
    });
  });

  const timers = [
    setInterval(() => hub.tick(Date.now()), 1_000),
    setInterval(() => moderation.prune(Date.now()), 3_600_000),
    // Phones drop off the network without closing the socket. Find out, so nobody
    // is left matched with a ghost.
    setInterval(() => {
      for (const ws of wss.clients) {
        if (!alive.delete(ws)) ws.terminate();
        else ws.ping();
      }
    }, 15_000),
  ];

  return {
    server,
    async close() {
      timers.forEach(clearInterval);
      for (const ws of wss.clients) ws.close(1001);
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
