import { randomUUID } from 'node:crypto';
import {
  parseClientMessage,
  type ClientMessage,
  type Origin,
  type Profile,
  type ServerMessage,
} from '../shared/protocol.ts';
import type { Config } from './config.ts';
import { originOf, type CountryOf } from './country.ts';
import { hashIp, iceServers, issueToken, readToken } from './identity.ts';
import { Matchmaker, sharedInterests } from './matchmaker.ts';
import type { Media } from './media.ts';
import { TRUSTED_AFTER_MS, type Moderation } from './moderation.ts';
import { RateLimit } from './rate-limit.ts';
import { Spaces } from './spaces.ts';
import { keep, REPORT_WINDOW_MS } from './transcript.ts';

/** The part of a WebSocket the hub needs, so tests can use a plain object. */
export interface Connection {
  send(message: ServerMessage): void;
  close(): void;
}

const NOBODY: Profile = { langs: [], interests: [] };

export class Client {
  device = '';
  issuedAt = 0;
  profile = NOBODY;
  /** What other people are told about where this person is. */
  from: Origin | null = null;
  match: Match | null = null;
  conn: Connection;
  ip: string;
  frames: RateLimit;
  chats: RateLimit;
  nexts: RateLimit;

  constructor(conn: Connection, ip: string, now: number) {
    this.conn = conn;
    this.ip = ip;
    this.frames = new RateLimit(120, 30, now); // ICE candidates arrive in bursts
    this.chats = new RateLimit(8, 2, now);
    this.nexts = new RateLimit(10, 0.7, now);
  }
}

type SpaceMessage = Exclude<
  ClientMessage,
  { t: 'hello' | 'next' | 'stop' | 'signal' | 'preview' | 'chat' | 'block' | 'report' }
>;

interface Side {
  client: Client;
  device: string;
  ipHash: string;
  knownForMs: number;
  reported: boolean;
  previewed: boolean;
}

interface Match {
  id: string;
  sides: [Side, Side];
  chat: { from: Side; text: string }[];
  startedAt: number;
  endedAt: number | null;
}

/** Owns every live connection and match. */
export class Hub {
  #config: Config;
  #moderation: Moderation;
  #clients = new Set<Client>();
  #matchmaker = new Matchmaker<Client>();
  #matches = new Map<string, Match>();
  #spaces: Spaces | null;
  #lastOnline = 0;
  #countryOf: CountryOf;

  /** Without `media` there are no group rooms or broadcasts. */
  constructor(
    config: Config,
    moderation: Moderation,
    media: Media | null = null,
    countryOf: CountryOf = () => null,
  ) {
    this.#countryOf = countryOf;
    this.#config = config;
    this.#moderation = moderation;
    this.#spaces =
      media &&
      new Spaces(config, moderation, this.#matchmaker, media, (device, now) =>
        this.kick(device, now),
      );
  }

  get online(): number {
    let n = 0;
    for (const c of this.#clients) if (c.device) n += 1;
    return n;
  }

  /** Returns null when this address already has too many connections open. */
  connect(conn: Connection, ip: string, now: number): Client | null {
    let sameIp = 0;
    for (const c of this.#clients) if (c.ip === ip) sameIp += 1;
    if (sameIp >= this.#config.maxConnectionsPerIp) {
      conn.send({ t: 'error', code: 'too-many-connections' });
      return null;
    }
    const client = new Client(conn, ip, now);
    this.#clients.add(client);
    return client;
  }

  disconnect(client: Client, now: number): void {
    this.#leave(client, now);
    this.#clients.delete(client);
  }

  receive(client: Client, raw: string, now: number): void {
    if (!client.frames.take(now)) return client.conn.close();
    const msg = parseClientMessage(raw);
    if (!msg) return client.conn.send({ t: 'error', code: 'bad-message' });
    if (msg.t === 'hello') return this.#hello(client, msg, now);
    if (!client.device) return client.conn.send({ t: 'error', code: 'hello-first' });
    this.#handle(client, msg, now);
  }

  /** Called about once a second. */
  tick(now: number): void {
    this.#pair(now);
    this.#spaces?.tick(now);
    for (const [id, m] of this.#matches) {
      if (m.endedAt !== null && now - m.endedAt > REPORT_WINDOW_MS) this.#matches.delete(id);
    }
    const count = this.online;
    if (count !== this.#lastOnline) {
      this.#lastOnline = count;
      for (const c of this.#clients) if (c.device) c.conn.send({ t: 'online', count });
    }
  }

  /** Drops everyone connected from a device that has just been banned. */
  kick(device: string, now: number): void {
    for (const c of [...this.#clients]) if (c.device === device) this.#rejectIfBanned(c, now);
  }

  #hello(client: Client, msg: ClientMessage & { t: 'hello' }, now: number): void {
    // Changing device mid-session would let someone slip out of a report.
    if (client.device) return client.conn.send({ t: 'error', code: 'bad-message' });
    const known = readToken(this.#config.secret, msg.token);
    const { device, token } = known
      ? { device: known, token: msg.token! }
      : issueToken(this.#config.secret, now);
    client.device = device.id;
    client.issuedAt = device.issuedAt;
    client.profile = msg.profile;
    client.from = originOf(this.#countryOf(client.ip), msg.profile.region);
    // Mobile networks put many people behind one address, so an address ban only stops new
    // browsers, and only when they arrive. Otherwise it would lock out a whole network.
    // Someone who had a chat minutes ago is not arriving: they may be back to report it.
    const arriving =
      now - device.issuedAt < TRUSTED_AFTER_MS &&
      ![...this.#matches.values()].some((m) => m.sides.some((s) => s.device === device.id)) &&
      !this.#spaces?.remembers(device.id);
    if (this.#rejectIfBanned(client, now, arriving)) return;
    client.conn.send({
      t: 'welcome',
      token,
      iceServers: iceServers(this.#config, device.id, now),
      relayOnly: this.#config.relayOnly,
      online: this.online,
      ...(client.from ? { from: client.from } : {}),
    });
  }

  #handle(client: Client, msg: Exclude<ClientMessage, { t: 'hello' }>, now: number): void {
    switch (msg.t) {
      case 'next':
        this.#leave(client, now);
        if (!client.nexts.take(now)) {
          return client.conn.send({ t: 'error', code: 'too-fast' });
        }
        if (this.#rejectIfBanned(client, now)) return;
        client.conn.send({ t: 'waiting' });
        this.#matchmaker.add(client, now);
        return this.#pair(now);

      case 'stop':
        return this.#leave(client, now);

      case 'signal':
        return this.#partner(client, msg.match)?.client.conn.send(msg);

      case 'preview': {
        const partner = this.#partner(client, msg.match);
        const me = client.match?.sides.find((s) => s.client === client);
        // One still for each match, so it cannot be turned into a film.
        if (!partner || !me || me.previewed) return;
        me.previewed = true;
        return partner.client.conn.send(msg);
      }

      case 'chat': {
        const partner = this.#partner(client, msg.match);
        if (!partner) return;
        if (!client.chats.take(now)) return client.conn.send({ t: 'error', code: 'too-fast' });
        const match = client.match!;
        keep(match.chat, { from: match.sides.find((s) => s !== partner)!, text: msg.text });
        return partner.client.conn.send(msg);
      }

      case 'block':
      case 'report': {
        const match = this.#matches.get(msg.match);
        const me = match?.sides.find((s) => s.device === client.device);
        const them = match?.sides.find((s) => s.device !== client.device);
        if (!match || !me || !them) {
          if (msg.t === 'report') client.conn.send({ t: 'report-failed', match: msg.match });
          return;
        }
        this.#matchmaker.block(me.device, them.device);
        if (client.match === match) this.#leave(client, now);
        if (msg.t === 'block') return;

        const taken = () => client.conn.send({ t: 'reported', match: match.id });
        if (me.reported) return taken();
        const outcome = this.#moderation.report(
          {
            reason: msg.reason,
            ...(msg.details ? { details: msg.details } : {}),
            reporter: { device: me.device, ipHash: me.ipHash, knownForMs: me.knownForMs },
            accused: { device: them.device, ipHash: them.ipHash },
            lastedMs: (match.endedAt ?? now) - match.startedAt,
            chat: match.chat.map((l) => ({
              from: l.from === me ? 'reporter' : 'accused',
              text: l.text,
            })),
          },
          now,
        );
        if (outcome === 'full') {
          return client.conn.send({ t: 'report-failed', match: match.id });
        }
        me.reported = true;
        taken();
        if (outcome === 'banned') this.kick(them.device, now);
        return;
      }

      default:
        if (this.#spaces) return this.#handleSpace(this.#spaces, client, msg, now);
        return client.conn.send({ t: 'error', code: 'bad-message' });
    }
  }

  #handleSpace(spaces: Spaces, client: Client, msg: SpaceMessage, now: number): void {
    switch (msg.t) {
      case 'live-list':
        return client.conn.send({ t: 'live-list', lives: spaces.list(client) });
      case 'space-chat':
        return spaces.chat(client, msg, now);
      case 'space-block':
        return spaces.block(client, msg, now);
      case 'space-report':
        return spaces.report(client, msg, now);
    }
    // Everything left is a way into a space.
    if (!client.nexts.take(now)) return client.conn.send({ t: 'error', code: 'too-fast' });
    if (this.#rejectIfBanned(client, now)) return;
    this.#leaveMatch(client, now);
    if (msg.t === 'group') return spaces.joinGroup(client, now);
    if (msg.t === 'live-start') return spaces.goLive(client, msg.title, now);
    spaces.watch(client, msg.space, now);
  }

  /** The other side of the client's current match, or null if the message is for an old one. */
  #partner(client: Client, matchId: string): Side | null {
    if (client.match?.id !== matchId) return null;
    return client.match.sides.find((s) => s.client !== client) ?? null;
  }

  #leave(client: Client, now: number): void {
    this.#spaces?.leave(client, now);
    this.#leaveMatch(client, now);
  }

  #leaveMatch(client: Client, now: number): void {
    this.#matchmaker.remove(client);
    const match = client.match;
    if (!match) return;
    match.endedAt = now;
    for (const { client: c } of match.sides) {
      c.match = null;
      if (c !== client) c.conn.send({ t: 'ended', match: match.id });
    }
  }

  #pair(now: number): void {
    for (const pair of this.#matchmaker.match(now)) {
      const side = (client: Client): Side => ({
        client,
        device: client.device,
        ipHash: hashIp(this.#config.secret, client.ip),
        knownForMs: now - client.issuedAt,
        reported: false,
        previewed: false,
      });
      const match: Match = {
        id: randomUUID(),
        sides: [side(pair[0]), side(pair[1])],
        chat: [],
        startedAt: now,
        endedAt: null,
      };
      this.#matches.set(match.id, match);
      const interests = sharedInterests(pair[0].profile, pair[1].profile);
      pair.forEach((client, i) => {
        const { from } = pair[1 - i]!;
        client.match = match;
        client.conn.send({
          t: 'matched',
          match: match.id,
          initiator: i === 0,
          interests,
          ...(from ? { from } : {}),
        });
      });
    }
  }

  #rejectIfBanned(client: Client, now: number, checkAddress = false): boolean {
    const ipHash = checkAddress ? hashIp(this.#config.secret, client.ip) : null;
    const until = this.#moderation.bannedUntil({ device: client.device, ipHash }, now);
    if (until === null) return false;
    this.#leave(client, now);
    client.conn.send({ t: 'banned', until });
    client.conn.close();
    return true;
  }
}
