import { randomUUID } from 'node:crypto';
import type {
  ClientMessage,
  LiveSummary,
  Member,
  ServerMessage,
  SpaceEnd,
  SpaceKind,
} from '../shared/protocol.ts';
import type { Config } from './config.ts';
import type { Client } from './hub.ts';
import { hashIp } from './identity.ts';
import type { Media } from './media.ts';
import type { ChatLine, Moderation } from './moderation.ts';
import { keep, REPORT_WINDOW_MS } from './transcript.ts';

/** Things from the island, in the same spelling whatever language the reader uses. */
const NAMES = [
  'Dodo',
  'Payanke',
  'Letchi',
  'Mang',
  'Tamarin',
  'Flamboyan',
  'Goyav',
  'Vakwa',
  'Ravenala',
  'Ebenn',
  'Bilinbi',
  'Koray',
];

interface Person {
  member: Member;
  client: Client;
  device: string;
  ipHash: string;
  knownForMs: number;
  joinedAt: number;
  leftAt: number | null;
  /** Kept per person, so nobody else's chatter can push out what they wrote. */
  said: { at: number; text: string }[];
  /** Devices that already reported this person here. */
  reportedBy: Set<string>;
}

export interface Space {
  id: string;
  kind: SpaceKind;
  title: string;
  /** The broadcaster. Null in a group room, where everyone is equal. */
  host: Person | null;
  /** By member id, including people who left within the report window. */
  people: Map<string, Person>;
  /** How many messages there have been, to put them back in order for a report. */
  lines: number;
  opened: Promise<void>;
  viewersShown: number;
  endedAt: number | null;
  /** The media server confirmed the room is gone. */
  closed: boolean;
}

interface Blocks {
  block(a: string, b: string): void;
  blocked(a: string, b: string): boolean;
}

type Of<T extends ClientMessage['t']> = Extract<ClientMessage, { t: T }>;

const present = (space: Space) => [...space.people.values()].filter((p) => p.leftAt === null);

/** What the two of them wrote. Other people in the room did not agree to be in a report. */
function transcript(visits: Person[], them: Person): ChatLine[] {
  return [
    ...visits.flatMap((v) => v.said).map((l) => ({ ...l, from: 'reporter' as const })),
    ...them.said.map((l) => ({ ...l, from: 'accused' as const })),
  ]
    .sort((a, b) => a.at - b.at)
    .map(({ from, text }) => ({ from, text }));
}

/** How long two people were in the space at the same time. */
const together = (a: Person, b: Person, now: number) =>
  Math.max(0, Math.min(a.leftAt ?? now, b.leftAt ?? now) - Math.max(a.joinedAt, b.joinedAt));

/**
 * Group rooms and live broadcasts. This class decides who is in which space; the media
 * server only carries the video. LiveKit cannot cancel a token it has handed out, and keeps
 * giving connected people fresh ones, so someone who was removed can get back in for a few
 * minutes. Three things make that useless: `tick` throws out anyone who is not on our list,
 * browsers only play people on our list, and in a group room each browser tells LiveKit to
 * send its video only to people on our list.
 */
export class Spaces {
  #config: Config;
  #moderation: Moderation;
  #blocks: Blocks;
  #media: Media;
  #onBan: (device: string, now: number) => void;
  #spaces = new Map<string, Space>();
  #where = new Map<Client, { space: Space; person: Person }>();
  #sweeping = false;

  constructor(
    config: Config,
    moderation: Moderation,
    blocks: Blocks,
    media: Media,
    onBan: (device: string, now: number) => void,
  ) {
    this.#config = config;
    this.#moderation = moderation;
    this.#blocks = blocks;
    this.#media = media;
    this.#onBan = onBan;
  }

  /** Puts the client in the best group room with a free seat, or opens a new one. */
  joinGroup(client: Client, now: number): void {
    const last = this.#where.get(client)?.space;
    this.#leaveEverywhere(client, now);
    if (this.#crowded(client, 'group', this.#config.groupSize * this.#config.maxGroupRooms)) {
      return this.#refuse(client);
    }

    let best: Space | null = null;
    let bestScore = -1;
    for (const space of this.#open('group')) {
      const score = space === last ? -1 : this.#groupScore(space, client);
      if (score > bestScore) [best, bestScore] = [space, score];
    }
    if (!best) {
      if (this.#open('group').length >= this.#config.maxGroupRooms) return this.#refuse(client);
      best = this.#create('group', '');
    }
    this.#enter(best, client, 'member', now);
  }

  goLive(client: Client, title: string, now: number): void {
    this.#leaveEverywhere(client, now);
    if (this.#open('live').length >= this.#config.maxBroadcasts) return this.#refuse(client);
    this.#enter(this.#create('live', title), client, 'host', now);
  }

  watch(client: Client, id: string, now: number): void {
    this.#leaveEverywhere(client, now);
    const space = this.#spaces.get(id);
    if (!space || space.kind !== 'live' || space.endedAt !== null || !this.#mayWatch(space, client))
      return this.#end(client, id, 'over');
    if (
      present(space).length > this.#config.maxViewers ||
      this.#crowded(client, 'live', this.#config.maxViewers * this.#config.maxBroadcasts)
    ) {
      return this.#end(client, id, 'full');
    }
    this.#enter(space, client, 'viewer', now);
  }

  /** What this person may watch, most viewers first. */
  list(client: Client): LiveSummary[] {
    return this.#open('live')
      .filter((s) => this.#mayWatch(s, client))
      .map((s) => ({
        id: s.id,
        title: s.title,
        viewers: present(s).length - 1,
        langs: s.host!.client.profile.langs,
        ...(s.host!.member.place ? { place: s.host!.member.place } : {}),
      }))
      .sort((a, b) => b.viewers - a.viewers);
  }

  chat(client: Client, msg: Of<'space-chat'>, now: number): void {
    const here = this.#where.get(client);
    if (here?.space.id !== msg.space) return;
    if (!client.chats.take(now)) return client.conn.send({ t: 'error', code: 'too-fast' });
    const { space, person } = here;
    keep(person.said, { at: space.lines++, text: msg.text });
    for (const other of present(space)) {
      if (other === person || this.#hidden(person, other)) continue;
      other.client.conn.send({
        t: 'space-chat',
        space: space.id,
        from: person.member,
        text: msg.text,
      });
    }
  }

  block(client: Client, msg: Of<'space-block'>, now: number): void {
    const found = this.#find(client, msg.space, msg.member);
    if (found) this.#separate(found.space, found.me, found.them, now);
  }

  report(client: Client, msg: Of<'space-report'>, now: number): void {
    const about = { space: msg.space, member: msg.member };
    const found = this.#find(client, msg.space, msg.member);
    if (!found) return client.conn.send({ t: 'space-report-failed', ...about });
    const { space, me, them } = found;
    // The reporter may have left and come back, and each visit has its own entry.
    const visits = [...space.people.values()].filter((p) => p.device === me.device);
    this.#separate(space, me, them, now);

    const outcome = them.reportedBy.has(me.device)
      ? 'stored'
      : this.#moderation.report(
          {
            reason: msg.reason,
            ...(msg.details ? { details: msg.details } : {}),
            reporter: { device: me.device, ipHash: me.ipHash, knownForMs: me.knownForMs },
            accused: { device: them.device, ipHash: them.ipHash },
            lastedMs: visits.reduce((sum, v) => sum + together(v, them, now), 0),
            chat: transcript(visits, them),
            where: space.kind,
            ...(space.host === them ? { title: space.title } : {}),
          },
          now,
        );
    if (outcome === 'full') return client.conn.send({ t: 'space-report-failed', ...about });
    them.reportedBy.add(me.device);
    client.conn.send({ t: 'space-reported', ...about });
    if (outcome === 'banned') this.#onBan(them.device, now);
  }

  /** Whether this browser was in a space recently enough to come back and report it. */
  remembers(device: string): boolean {
    return [...this.#spaces.values()].some((s) =>
      [...s.people.values()].some((p) => p.device === device),
    );
  }

  leave(client: Client, now: number): void {
    const here = this.#where.get(client);
    if (!here) return;
    const { space, person } = here;
    this.#where.delete(client);
    person.leftAt = now;
    if (person === space.host || present(space).length === 0) return this.#close(space, now);
    // It may not have connected yet, in which case there is nobody to remove. The sweep in
    // tick() catches it if it connects later.
    this.#media.remove(space.id, person.member.id).catch(() => undefined);
    this.#announce(space);
  }

  tick(now: number): void {
    for (const space of this.#spaces.values()) {
      if (space.endedAt !== null) {
        if (now - space.endedAt > REPORT_WINDOW_MS) this.#spaces.delete(space.id);
        continue;
      }
      for (const [id, p] of space.people) {
        if (p.leftAt !== null && now - p.leftAt > REPORT_WINDOW_MS) space.people.delete(id);
      }
      // Counted here rather than on every arrival, so a rush of viewers stays cheap.
      if (space.kind === 'live' && space.viewersShown !== present(space).length - 1) {
        this.#announce(space, true);
      }
    }
    if (!this.#sweeping) {
      this.#sweeping = true;
      void this.#sweep().finally(() => (this.#sweeping = false));
    }
  }

  /** Throws out anyone the media server let in who is not on our list. */
  async #sweep(): Promise<void> {
    await Promise.allSettled(
      [...this.#spaces.values()].map(async (space) => {
        if (space.endedAt !== null) return space.closed ? undefined : this.#shut(space);
        await space.opened;
        for (const id of await this.#media.members(space.id)) {
          if (space.people.get(id)?.leftAt !== null) await this.#media.remove(space.id, id);
        }
      }),
    );
  }

  #open(kind: SpaceKind): Space[] {
    return [...this.#spaces.values()].filter((s) => s.kind === kind && s.endedAt === null);
  }

  /** One space per browser, however many tabs it has open. The newest one wins. */
  #leaveEverywhere(client: Client, now: number): void {
    for (const [other, { space }] of [...this.#where]) {
      if (other.device !== client.device) continue;
      this.leave(other, now);
      if (other !== client) this.#end(other, space.id, 'elsewhere');
    }
  }

  /**
   * Whether this address already holds half of all seats. A mobile network can share one
   * address, so it gets a lot, but nobody can fill every room from one place.
   */
  #crowded(client: Client, kind: SpaceKind, seats: number): boolean {
    const ipHash = hashIp(this.#config.secret, client.ip);
    let taken = 0;
    for (const { space, person } of this.#where.values()) {
      if (space.kind === kind && person.ipHash === ipHash) taken += 1;
    }
    return taken >= Math.max(2, Math.ceil(seats / 2));
  }

  /** -1 means this person must not join. Prefers a shared language, then a fuller room. */
  #groupScore(space: Space, client: Client): number {
    const people = present(space);
    if (people.length >= this.#config.groupSize) return -1;
    let speaks = false;
    for (const p of people) {
      if (p.device === client.device || this.#blocks.blocked(p.device, client.device)) return -1;
      speaks ||= p.client.profile.langs.some((l) => client.profile.langs.includes(l));
    }
    return people.length + (speaks ? 100 : 0);
  }

  #mayWatch(space: Space, client: Client): boolean {
    const host = space.host!.device;
    return host !== client.device && !this.#blocks.blocked(host, client.device);
  }

  #create(kind: SpaceKind, title: string): Space {
    const id = randomUUID();
    const space: Space = {
      id,
      kind,
      title,
      host: null,
      people: new Map(),
      lines: 0,
      opened: this.#media.open(id),
      viewersShown: 0,
      endedAt: null,
      closed: false,
    };
    // Whoever is waiting to enter sees the failure. This only stops Node from exiting.
    space.opened.catch(() => undefined);
    this.#spaces.set(id, space);
    return space;
  }

  #enter(space: Space, client: Client, role: 'member' | 'host' | 'viewer', now: number): void {
    const { place } = client.profile;
    const person: Person = {
      member: { id: randomUUID(), name: this.#name(space), ...(place ? { place } : {}) },
      client,
      device: client.device,
      ipHash: hashIp(this.#config.secret, client.ip),
      knownForMs: now - client.issuedAt,
      joinedAt: now,
      leftAt: null,
      said: [],
      reportedBy: new Set(),
    };
    if (role === 'host') space.host = person;
    space.people.set(person.member.id, person);
    this.#where.set(client, { space, person });
    void this.#admit(space, person, role);
  }

  async #admit(space: Space, person: Person, role: 'member' | 'host' | 'viewer'): Promise<void> {
    const { client, member } = person;
    const here = () => this.#where.get(client)?.person === person;
    try {
      await space.opened;
      const token = await this.#media.token(
        space.id,
        member.id,
        role === 'viewer' ? 'viewer' : 'talker',
      );
      if (!here()) return;
      client.conn.send({
        t: 'space',
        space: space.id,
        kind: space.kind,
        role,
        title: space.title,
        me: member,
        members: this.#visible(space, person),
        viewers: present(space).length - 1,
        url: this.#config.livekit!.url,
        token,
      });
      if (space.kind === 'group') this.#announce(space);
    } catch (err) {
      console.error('The video server did not answer:', err);
      if (!here()) return;
      this.leave(client, Date.now());
      this.#end(client, space.id, 'unavailable');
    }
  }

  #name(space: Space): string {
    const used = new Set([...space.people.values()].map((p) => p.member.name));
    const free = NAMES.filter((n) => !used.has(n));
    if (free.length) return free[Math.floor(Math.random() * free.length)]!;
    for (let i = 2; ; i++) {
      const name = NAMES.map((n) => `${n} ${i}`).find((n) => !used.has(n));
      if (name) return name;
    }
  }

  #hidden(a: Person, b: Person): boolean {
    return this.#blocks.blocked(a.device, b.device);
  }

  /** Whose video this person gets, apart from their own. */
  #visible(space: Space, person: Person): Member[] {
    const talkers = space.host ? [space.host] : present(space);
    return talkers.filter((p) => p !== person && !this.#hidden(p, person)).map((p) => p.member);
  }

  #announce(space: Space, force = false): void {
    if (space.kind === 'live' && !force) return;
    const people = present(space);
    space.viewersShown = people.length - 1;
    for (const p of people) {
      p.client.conn.send({
        t: 'space-members',
        space: space.id,
        members: this.#visible(space, p),
        viewers: space.viewersShown,
      });
    }
  }

  /** `them` may already have left. `me` may have too: people report on their way out. */
  #find(client: Client, spaceId: string, memberId: string) {
    const space = this.#spaces.get(spaceId);
    const them = space?.people.get(memberId);
    if (!space || !them) return null;
    const me = [...space.people.values()].findLast((p) => p.device === client.device);
    return me && me.device !== them.device ? { space, me, them } : null;
  }

  /** Blocks two people from each other, here and everywhere else. */
  #separate(space: Space, me: Person, them: Person, now: number): void {
    this.#blocks.block(me.device, them.device);
    if (space.endedAt !== null) return;
    if (space.kind === 'group') return this.#announce(space);
    // A broadcast cannot hide its host, so whoever is watching has to go.
    const viewer = me === space.host ? them : them === space.host ? me : null;
    if (viewer?.leftAt !== null) return;
    this.leave(viewer.client, now);
    this.#end(viewer.client, space.id, viewer === me ? 'left' : 'removed');
  }

  #close(space: Space, now: number): void {
    space.endedAt = now;
    for (const p of present(space)) {
      p.leftAt = now;
      this.#where.delete(p.client);
      this.#end(p.client, space.id, 'over');
    }
    // Deleting the room also makes every token for it useless. Rooms are never reused.
    this.#shut(space).catch((err: unknown) => console.error('Could not close a room:', err));
  }

  /** The sweep calls this again if it fails, so a banned broadcaster cannot stay on air. */
  async #shut(space: Space): Promise<void> {
    const opened = await space.opened.then(
      () => true,
      () => false,
    );
    if (opened) await this.#media.close(space.id);
    space.closed = true;
  }

  #refuse(client: Client): void {
    this.#end(client, '', 'full');
  }

  #end(client: Client, space: string, why: SpaceEnd): void {
    client.conn.send({ t: 'space-ended', space, why } satisfies ServerMessage);
  }
}
