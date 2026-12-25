import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '../../shared/protocol.ts';
import { loadConfig } from '../../server/config.ts';
import { hashIp } from '../../server/identity.ts';
import { Hub, type Client } from '../../server/hub.ts';
import type { Media, MediaRole } from '../../server/media.ts';
import { Moderation } from '../../server/moderation.ts';

/** Stands in for LiveKit. Like the real one, it lets a removed person come back. */
class FakeMedia implements Media {
  rooms = new Map<string, Set<string>>();
  roles = new Map<string, MediaRole>();
  down = false;
  #check() {
    if (this.down) throw new Error('down');
  }
  async open(room: string) {
    this.#check();
    this.rooms.set(room, new Set());
  }
  async close(room: string) {
    this.#check();
    this.rooms.delete(room);
  }
  async token(room: string, member: string, role: MediaRole) {
    this.roles.set(member, role);
    this.rooms.get(room)!.add(member);
    return `${room}/${member}`;
  }
  async members(room: string) {
    this.#check();
    return [...this.rooms.get(room)!];
  }
  async remove(room: string, member: string) {
    this.#check();
    this.rooms.get(room)?.delete(member);
  }
}

let dir: string;
let hub: Hub;
let media: FakeMedia;
let moderation: Moderation;
let ip = 0;

const LIVEKIT = { LIVEKIT_URL: 'wss://v.example', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' };

function start(env: Record<string, string> = {}, reportsToBan = 3) {
  moderation = new Moderation(dir, reportsToBan);
  media = new FakeMedia();
  hub = new Hub(loadConfig({ SECRET: 'test', ...LIVEKIT, ...env }), moderation, media);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moritv-'));
  start();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true });
});

/** Lets promises that are already settled run their callbacks. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

class Person {
  inbox: ServerMessage[] = [];
  closed = false;
  client: Client;
  constructor(langs = ['mfe'], token?: string, address = `10.1.0.${++ip}`) {
    this.client = hub.connect(
      { send: (m) => this.inbox.push(m), close: () => (this.closed = true) },
      address,
      0,
    )!;
    this.say({ t: 'hello', adult: true, profile: { langs, interests: [] }, token });
  }
  say(m: ClientMessage | object, now = 0) {
    hub.receive(this.client, JSON.stringify(m), now);
  }
  async do(m: ClientMessage, now = 0) {
    this.say(m, now);
    await settle();
    return this;
  }
  last<T extends ServerMessage['t']>(t: T) {
    return this.inbox.findLast((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  }
  get space() {
    return this.last('space')!;
  }
  get id() {
    return this.space.me.id;
  }
  /** Ids of the people whose video this person is told to play. */
  get sees() {
    const at = this.inbox.findLast((m) => m.t === 'space' || m.t === 'space-members');
    return (at as { members: { id: string }[] }).members.map((m) => m.id);
  }
}

const inGroup = async (langs?: string[]) => new Person(langs).do({ t: 'group' });

async function broadcast(viewers = 1) {
  const host = await new Person().do({ t: 'live-start', title: 'Sega' });
  const watching: Person[] = [];
  for (let i = 0; i < viewers; i++) {
    watching.push(await new Person().do({ t: 'live-watch', space: host.space.space }));
  }
  return { host, space: host.space.space, viewers: watching, viewer: watching[0]! };
}

describe('group rooms', () => {
  it('fills one room, tells everyone who is there, then opens another', async () => {
    start({ GROUP_SIZE: '3' });
    const [a, b, c, d] = [await inGroup(), await inGroup(), await inGroup(), await inGroup()];
    expect(a.sees).toEqual([b.id, c.id]);
    expect(c.sees).toEqual([a.id, b.id]);
    expect(d.space.space).not.toBe(a.space.space);
    expect(new Set([a, b, c].map((p) => p.space.me.name)).size).toBe(3);
    expect(media.roles.get(a.id)).toBe('talker');
  });

  it('prefers a room that shares a language, but mixes people rather than leaving one alone', async () => {
    start({ GROUP_SIZE: '2' });
    const a = await inGroup(['fr']);
    const b = await inGroup(['fr']);
    expect(b.space.space).toBe(a.space.space);
    const c = await inGroup(['mfe']);
    const d = await inGroup(['en']);
    expect(d.space.space).toBe(c.space.space);
  });

  it('moves on to a different room and cleans up the empty one', async () => {
    const a = await inGroup();
    const first = a.space.space;
    await a.do({ t: 'group' });
    expect(a.space.space).not.toBe(first);
    expect([...media.rooms.keys()]).toEqual([a.space.space]);
  });

  it('limits how many rooms there are', async () => {
    start({ GROUP_SIZE: '2', MAX_GROUP_ROOMS: '1' });
    await inGroup();
    await inGroup();
    expect((await inGroup()).last('space-ended')?.why).toBe('full');
  });

  it('passes chat on, only inside the room', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    const outsider = new Person();
    await a.do({ t: 'space-chat', space: a.space.space, text: 'bonzour' });
    await outsider.do({ t: 'space-chat', space: a.space.space, text: 'spam' });
    expect(b.last('space-chat')).toMatchObject({ from: a.space.me, text: 'bonzour' });
    expect(b.inbox.filter((m) => m.t === 'space-chat')).toHaveLength(1);
  });

  it('hides two people from each other after a block, and never puts them together again', async () => {
    const [a, b, c] = [await inGroup(), await inGroup(), await inGroup()];
    const space = a.space.space;
    await a.do({ t: 'space-block', space, member: b.id });
    expect(a.sees).toEqual([c.id]);
    expect(b.sees).toEqual([c.id]);
    expect(c.sees).toEqual([a.id, b.id]);
    await b.do({ t: 'space-chat', space, text: 'hey' });
    expect(a.last('space-chat')).toBeUndefined();
    expect(c.last('space-chat')?.text).toBe('hey');

    await b.do({ t: 'stop' });
    await b.do({ t: 'group' });
    expect(b.space.space).not.toBe(space);
  });

  it('gives one browser one seat, however many tabs it opens', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    const tab = await new Person(['mfe'], a.last('welcome')!.token).do({ t: 'group' });
    expect(a.last('space-ended')?.why).toBe('elsewhere');
    expect(tab.space.space).toBe(b.space.space);
    expect(b.sees).toEqual([tab.id]);
  });

  it('does not let one address take every seat', async () => {
    start({ GROUP_SIZE: '2', MAX_GROUP_ROOMS: '2' });
    const same = () => new Person(['mfe'], undefined, '10.9.9.9').do({ t: 'group' });
    await same();
    await same();
    expect((await same()).last('space-ended')?.why).toBe('full');
    expect((await inGroup()).space.role).toBe('member');
  });

  it('leaves the room when the person goes back to one-to-one chat', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    await b.do({ t: 'next' });
    expect(a.sees).toEqual([]);
  });
});

describe('broadcasts', () => {
  it('lets one person send and the others only watch', async () => {
    const { host, viewer } = await broadcast();
    expect(media.roles.get(host.id)).toBe('talker');
    expect(media.roles.get(viewer.id)).toBe('viewer');
    expect(viewer.sees).toEqual([host.id]);
    expect(viewer.space).toMatchObject({ role: 'viewer', title: 'Sega' });
    hub.tick(0);
    expect(host.last('space-members')).toMatchObject({ viewers: 1, members: [] });
  });

  it('is listed until the broadcaster leaves, which ends it for everyone', async () => {
    const { host, viewer } = await broadcast();
    const other = await new Person().do({ t: 'live-list' });
    expect(other.last('live-list')?.lives).toMatchObject([{ title: 'Sega', viewers: 1 }]);
    hub.disconnect(host.client, 0);
    await settle();
    expect(viewer.last('space-ended')?.why).toBe('over');
    expect(media.rooms.size).toBe(0);
    await other.do({ t: 'live-list' });
    expect(other.last('live-list')?.lives).toEqual([]);
  });

  it('limits broadcasts and viewers', async () => {
    start({ MAX_VIEWERS: '1' });
    const { space } = await broadcast(1);
    const second = await new Person().do({ t: 'live-watch', space });
    expect(second.last('space-ended')?.why).toBe('full');
    await second.do({ t: 'live-start', title: 'Me too' });
    expect(second.last('space')).toBeUndefined();
  });

  it('lets the broadcaster remove a viewer for good', async () => {
    const { host, space, viewer } = await broadcast();
    await host.do({ t: 'space-block', space, member: viewer.id });
    expect(viewer.last('space-ended')?.why).toBe('removed');
    expect(media.rooms.get(space)!.has(viewer.id)).toBe(false);
    await viewer.do({ t: 'live-watch', space });
    expect(viewer.last('space-ended')?.why).toBe('over');
    await viewer.do({ t: 'live-list' });
    expect(viewer.last('live-list')?.lives).toEqual([]);
  });
});

describe('reports in rooms and broadcasts', () => {
  it('names the person, keeps only the two sides of the chat, and separates them', async () => {
    const [a, b, c] = [await inGroup(), await inGroup(), await inGroup()];
    const space = a.space.space;
    await a.do({ t: 'space-chat', space, text: 'hi' });
    await b.do({ t: 'space-chat', space, text: 'rude' });
    await c.do({ t: 'space-chat', space, text: 'private' });
    await a.do({ t: 'space-report', space, member: b.id, reason: 'hate' });
    expect(a.last('space-reported')?.member).toBe(b.id);
    expect(a.sees).toEqual([c.id]);
    expect(moderation.reports()).toMatchObject([
      {
        where: 'group',
        accused: { device: b.client.device },
        chat: [
          { from: 'reporter', text: 'hi' },
          { from: 'accused', text: 'rude' },
        ],
      },
    ]);
  });

  it('works for someone who has left, but not for long, and only from inside', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    const report = {
      t: 'space-report',
      space: a.space.space,
      member: b.id,
      reason: 'spam',
    } as const;
    await b.do({ t: 'stop' });
    const outsider = await new Person().do(report);
    expect(outsider.last('space-report-failed')?.member).toBe(b.id);
    expect(moderation.reports()).toHaveLength(0);
    await a.do(report);
    await a.do(report);
    expect(moderation.reports()).toHaveLength(1);

    const c = await inGroup();
    await c.do({ t: 'stop' });
    hub.tick(11 * 60_000);
    await a.do({ ...report, member: c.id }, 11 * 60_000);
    expect(moderation.reports()).toHaveLength(1);
  });

  it('can be sent again after a lost connection, or after going back to the front page', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    const report = {
      t: 'space-report',
      space: a.space.space,
      member: b.id,
      reason: 'spam',
    } as const;
    await a.do(report);
    hub.disconnect(a.client, 0);
    const again = await new Person(['mfe'], a.last('welcome')!.token).do(report);
    expect(again.last('space-reported')).toBeDefined();
    expect(moderation.reports()).toHaveLength(1);
  });

  it('can be made from a banned address by someone who was just in a room', async () => {
    const a = await inGroup();
    const b = await inGroup();
    const accused = { device: 'other', ipHash: hashIp('test', a.client.ip) };
    moderation.report(
      {
        reason: 'spam',
        reporter: { device: 'x', ipHash: 'x', knownForMs: 0 },
        accused,
        lastedMs: 0,
        chat: [],
      },
      0,
    );
    moderation.banFromReport(moderation.reports()[0]!.id, 1, 0);
    const token = a.last('welcome')!.token;
    hub.disconnect(a.client, 0);

    const newcomer = new Person(['mfe'], undefined, a.client.ip);
    expect(newcomer.last('banned')).toBeDefined();
    const back = new Person(['mfe'], token, a.client.ip);
    await back.do({ t: 'space-report', space: a.space.space, member: b.id, reason: 'spam' });
    expect(back.last('space-reported')).toBeDefined();
  });

  it('are refused, but still separate people, when one address sends far too many', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    vi.spyOn(moderation, 'report').mockReturnValue('full');
    await a.do({ t: 'space-report', space: a.space.space, member: b.id, reason: 'spam' });
    expect(a.last('space-report-failed')?.member).toBe(b.id);
    expect(a.sees).toEqual([]);
  });

  it('keeps what someone wrote, however much the others write afterwards', async () => {
    const [a, b, c] = [await inGroup(), await inGroup(), await inGroup()];
    const space = a.space.space;
    await b.do({ t: 'space-chat', space, text: 'threat' });
    for (let i = 0; i < 300; i++) c.say({ t: 'space-chat', space, text: `${i}` }, i * 1_000);
    await a.do({ t: 'space-report', space, member: b.id, reason: 'hate' }, 300_000);
    expect(moderation.reports()[0]!.chat).toEqual([{ from: 'accused', text: 'threat' }]);
  });

  it('says how long the two were together, over every visit', async () => {
    const { host, space, viewer } = await broadcast();
    await viewer.do({ t: 'stop' }, 10_000);
    await viewer.do({ t: 'live-watch', space }, 60_000);
    await viewer.do({ t: 'space-chat', space, text: 'back' }, 61_000);
    const report = { t: 'space-report', space, member: host.id, reason: 'hate' } as const;
    await viewer.do(report, 65_000);
    expect(moderation.reports()[0]).toMatchObject({ lastedMs: 15_000, chat: [{ text: 'back' }] });
  });

  it('takes a banned broadcaster off the air and keeps them out', async () => {
    const { host, space, viewers } = await broadcast(4);
    const token = host.last('welcome')!.token;
    for (const v of viewers.slice(0, 3)) {
      await v.do({ t: 'space-report', space, member: host.id, reason: 'sexual' });
    }
    expect(host.closed).toBe(true);
    expect(viewers[3]!.last('space-ended')?.why).toBe('over');
    expect(media.rooms.size).toBe(0);
    expect(moderation.reports()[0]).toMatchObject({ where: 'live', title: 'Sega' });
    expect(new Person(['mfe'], token).last('banned')).toBeDefined();
  });

  it('bans someone already in a room when they try to enter another', async () => {
    const a = await inGroup();
    const id = 'x';
    moderation.report(
      {
        reason: 'spam',
        reporter: { device: id, ipHash: id, knownForMs: 0 },
        accused: { device: a.client.device, ipHash: id },
        lastedMs: 0,
        chat: [],
      },
      0,
    );
    moderation.banFromReport(moderation.reports()[0]!.id, 1, 0);
    await a.do({ t: 'live-start', title: 'Hi' });
    expect(a.last('banned')).toBeDefined();
    expect(media.rooms.size).toBe(0);
  });
});

describe('the media server', () => {
  it('has anyone thrown out who comes back with an old token', async () => {
    const [a, b] = [await inGroup(), await inGroup()];
    const room = media.rooms.get(a.space.space)!;
    await b.do({ t: 'stop' });
    room.add(b.id).add('stranger');
    hub.tick(10_000);
    await settle();
    expect([...room]).toEqual([a.id]);
  });

  it('is asked again to close a room if it did not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const a = await inGroup();
    media.down = true;
    await a.do({ t: 'stop' });
    expect(media.rooms.size).toBe(1);
    media.down = false;
    hub.tick(10_000);
    await settle();
    expect(media.rooms.size).toBe(0);
  });

  it('failing sends people back with a reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    media.down = true;
    const a = await inGroup();
    expect(a.last('space-ended')?.why).toBe('unavailable');
    media.down = false;
    await a.do({ t: 'group' });
    expect(a.space.role).toBe('member');
  });

  it('is not needed: without it, rooms are off', async () => {
    hub = new Hub(loadConfig({ SECRET: 'test' }), moderation);
    expect((await inGroup()).last('error')?.code).toBe('bad-message');
  });
});

describe('settings', () => {
  it('derives the API address and refuses half a configuration', () => {
    expect(loadConfig(LIVEKIT).livekit?.apiUrl).toBe('https://v.example');
    expect(loadConfig({}).livekit).toBeNull();
    expect(() => loadConfig({ LIVEKIT_URL: 'wss://v.example' })).toThrow('LIVEKIT_API_KEY');
    expect(() => loadConfig({ ...LIVEKIT, LIVEKIT_URL: 'https://v.example' })).toThrow('wss://');
  });
});
