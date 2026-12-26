import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ServerMessage } from '../../shared/protocol.ts';
import { loadConfig } from '../../server/config.ts';
import { Hub, type Client } from '../../server/hub.ts';
import { hashIp, issueToken } from '../../server/identity.ts';
import { Moderation, REPORT_RETENTION_MS } from '../../server/moderation.ts';

let dir: string;
let hub: Hub;
let moderation: Moderation;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moritv-'));
  moderation = new Moderation(dir, 3);
  hub = new Hub(loadConfig({ SECRET: 'test', MAX_CONNECTIONS_PER_IP: '2' }), moderation);
});
afterEach(() => rmSync(dir, { recursive: true }));

class Person {
  inbox: ServerMessage[] = [];
  closed = false;
  client: Client | null;
  ip: string;
  constructor(ip: string) {
    this.ip = ip;
    this.client = hub.connect(
      { send: (m) => this.inbox.push(m), close: () => (this.closed = true) },
      ip,
      0,
    );
  }
  send(m: ClientMessage | object, now = 0) {
    hub.receive(this.client!, JSON.stringify(m), now);
    return this;
  }
  hello(token?: string, now = 0) {
    return this.send(
      { t: 'hello', adult: true, profile: { langs: ['mfe'], interests: [] }, token },
      now,
    );
  }
  last<T extends ServerMessage['t']>(t: T) {
    return this.inbox.findLast((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  }
}

let ip = 0;
const join2 = (now = 0) => new Person(`10.0.0.${++ip}`).hello(undefined, now);

function pair(now = 0) {
  const a = join2(now).send({ t: 'next' }, now);
  const b = join2(now).send({ t: 'next' }, now);
  return { a, b, match: a.last('matched')!.match };
}

describe('what people are told about each other', () => {
  const countries: Record<string, string> = { '1.0.0.1': 'MU', '1.0.0.2': 'FR' };
  const meet = (ip: string, region?: string) => {
    hub = new Hub(loadConfig({ SECRET: 'test' }), moderation, null, (ip) => countries[ip] ?? null);
    const profile = { langs: ['mfe'], interests: [], region };
    const a = new Person(ip).send({ t: 'hello', adult: true, profile }).send({ t: 'next' });
    const b = new Person('9.9.9.9').hello().send({ t: 'next' });
    expect(a.last('welcome')!.from).toEqual(b.last('matched')!.from);
    return b.last('matched')!.from;
  };

  it('shows the area in Mauritius, and only the country elsewhere', () => {
    expect(meet('1.0.0.1', 'north')).toEqual({ country: 'MU', region: 'north' });
    expect(meet('1.0.0.1')).toEqual({ country: 'MU' });
    expect(meet('1.0.0.2', 'north')).toEqual({ country: 'FR' });
    expect(meet('10.0.0.1', 'north')).toEqual({ country: 'MU', region: 'north' });
    expect(meet('10.0.0.1')).toBeUndefined();
  });

  it('passes on one blurred still for each match, and only to the other person', () => {
    const { a, b, match } = pair();
    const pixels = 'A'.repeat(1200);
    a.send({ t: 'preview', match, pixels }).send({ t: 'preview', match, pixels });
    expect(b.inbox.filter((m) => m.t === 'preview')).toEqual([{ t: 'preview', match, pixels }]);
    expect(a.last('preview')).toBeUndefined();
    a.send({ t: 'stop' });
    b.send({ t: 'preview', match, pixels });
    expect(a.last('preview')).toBeUndefined();
  });
});

describe('matching and relaying', () => {
  it('needs a hello before anything else', () => {
    const p = new Person('1.1.1.1').send({ t: 'next' });
    expect(p.last('error')?.code).toBe('hello-first');
  });

  it('matches two people with exactly one initiator, then relays', () => {
    const { a, b, match } = pair();
    expect(b.last('matched')?.match).toBe(match);
    expect(a.last('matched')!.initiator).not.toBe(b.last('matched')!.initiator);

    a.send({ t: 'chat', match, text: 'bonzour' });
    expect(b.last('chat')).toEqual({ t: 'chat', match, text: 'bonzour' });
    b.send({ t: 'signal', match, signal: { kind: 'answer', sdp: 'x' } });
    expect(a.last('signal')?.signal).toEqual({ kind: 'answer', sdp: 'x' });
  });

  it('drops messages meant for a match that is over', () => {
    const { a, b, match } = pair();
    a.send({ t: 'next' });
    expect(b.last('ended')?.match).toBe(match);
    a.send({ t: 'chat', match, text: 'too late' });
    expect(b.last('chat')).toBeUndefined();
  });

  it('tells the partner when someone disconnects', () => {
    const { a, b, match } = pair();
    hub.disconnect(a.client!, 0);
    expect(b.last('ended')?.match).toBe(match);
    expect(hub.online).toBe(1);
  });
});

describe('limits', () => {
  it('caps connections from one address', () => {
    new Person('9.9.9.9');
    new Person('9.9.9.9');
    const third = new Person('9.9.9.9');
    expect(third.client).toBeNull();
    expect(third.last('error')?.code).toBe('too-many-connections');
  });

  it('slows down rapid skipping and chat floods', () => {
    const { a, b, match } = pair();
    for (let i = 0; i < 20; i++) a.send({ t: 'chat', match, text: 'spam' });
    expect(b.inbox.filter((m) => m.t === 'chat')).toHaveLength(8);
    for (let i = 0; i < 20; i++) b.send({ t: 'next' });
    expect(b.last('error')?.code).toBe('too-fast');
  });

  it('does not let a client change identity mid-session', () => {
    const a = join2();
    a.hello();
    expect(a.last('error')?.code).toBe('bad-message');
  });
});

describe('reporting', () => {
  it('stores who said what, ends the match, and hashes addresses', () => {
    const { a, b, match } = pair();
    a.send({ t: 'chat', match, text: 'hi' });
    b.send({ t: 'chat', match, text: 'rude' });
    a.send({ t: 'report', match, reason: 'harassment', details: 'bad' });

    expect(a.last('reported')?.match).toBe(match);
    expect(b.last('ended')?.match).toBe(match);
    const [report] = moderation.reports();
    expect(report).toMatchObject({
      reason: 'harassment',
      details: 'bad',
      accused: { device: b.client!.device },
      chat: [
        { from: 'reporter', text: 'hi' },
        { from: 'accused', text: 'rude' },
      ],
    });
    const onDisk = readFileSync(join(dir, 'moderation.json'), 'utf8');
    expect(onDisk).not.toContain(a.ip);
    expect(onDisk).not.toContain(b.ip);
  });

  it('works after the other person has already left, but only once and not for long', () => {
    const { a, b, match } = pair();
    b.send({ t: 'stop' });
    a.send({ t: 'report', match, reason: 'sexual' });
    a.send({ t: 'report', match, reason: 'sexual' });
    expect(moderation.reports()).toHaveLength(1);

    const later = pair();
    later.b.send({ t: 'stop' });
    hub.tick(11 * 60_000);
    later.a.send({ t: 'report', match: later.match, reason: 'spam' }, 11 * 60_000);
    expect(moderation.reports()).toHaveLength(1);
    expect(later.a.last('report-failed')?.match).toBe(later.match);
  });

  it('can be sent again after reconnecting, and is stored once', () => {
    const { a, match } = pair();
    const { token } = a.last('welcome')!;
    a.send({ t: 'report', match, reason: 'hate' });
    hub.disconnect(a.client!, 0);
    const back = new Person(a.ip).hello(token).send({ t: 'report', match, reason: 'hate' });
    expect(back.last('reported')?.match).toBe(match);
    expect(moderation.reports()).toHaveLength(1);
  });

  it('keeps the start of a chat however much filler follows', () => {
    const { a, b, match } = pair();
    b.send({ t: 'chat', match, text: 'the threat' });
    for (let i = 1; i <= 400; i++) b.send({ t: 'chat', match, text: `filler ${i}` }, i * 1_000);
    a.send({ t: 'report', match, reason: 'blackmail' }, 401_000);
    const { chat } = moderation.reports()[0]!;
    expect(chat).toHaveLength(200);
    expect(chat[0]!.text).toBe('the threat');
    expect(chat.at(-1)!.text).toBe('filler 400');
  });

  it('cannot be aimed at a match you were not in', () => {
    const { match } = pair();
    join2().send({ t: 'report', match, reason: 'spam' });
    expect(moderation.reports()).toHaveLength(0);
  });

  it('bans after three different people report, and the ban follows the device', () => {
    const bad = join2();
    const { token } = bad.last('welcome')!;
    const neighbour = new Person(bad.ip).hello();
    for (let i = 0; i < 3; i++) {
      const now = i * 10_000;
      bad.send({ t: 'next' }, now);
      const victim = join2(now).send({ t: 'next' }, now);
      victim.send({ t: 'report', match: victim.last('matched')!.match, reason: 'sexual' }, now);
      expect(bad.closed).toBe(i === 2);
    }
    expect(bad.last('banned')).toBeDefined();
    hub.disconnect(bad.client!, 60_000);
    neighbour.send({ t: 'next' }, 60_000);
    expect(neighbour.closed).toBe(false);
    hub.disconnect(neighbour.client!, 60_000);

    const elsewhere = new Person('77.7.7.7').hello(token, 60_000);
    expect(elsewhere.last('banned')).toBeDefined();
    const sameAddress = new Person(bad.ip).hello(undefined, 60_000);
    expect(sameAddress.last('banned')).toBeDefined();
    hub.disconnect(sameAddress.client!, 60_000);
    const nextDay = new Person(bad.ip).hello(token, 25 * 3_600_000);
    expect(nextDay.last('welcome')).toBeDefined();
  });

  it('counts one address once, however many browsers it opens', () => {
    const accused = { device: 'x', ipHash: 'x' };
    for (let i = 0; i < 5; i++) {
      const reporter = { device: `r${i}`, ipHash: 'same', knownForMs: 0 };
      expect(
        moderation.report({ reason: 'spam', reporter, accused, lastedMs: 0, chat: [] }, i),
      ).toBe('stored');
    }
  });
});

describe('people who share one mobile network', () => {
  const HOUR = 3_600_000;
  const accused = { device: 'x', ipHash: 'x' };
  const from = (device: string, ipHash: string, knownForMs: number) => ({
    reason: 'sexual' as const,
    reporter: { device, ipHash, knownForMs },
    accused,
    lastedMs: 60_000,
    chat: [],
  });

  it('count as two at most, so a ban always needs a second address', () => {
    for (const d of ['a', 'b', 'c', 'd']) {
      expect(moderation.report(from(d, 'carrier', HOUR), 0)).toBe('stored');
    }
    expect(moderation.reports()[0]!.reportsAgainst).toBe(4);
    expect(moderation.report(from('e', 'elsewhere', 0), 0)).toBe('banned');
  });

  it('count as one while their browsers are new', () => {
    for (const d of ['a', 'b', 'c', 'd']) moderation.report(from(d, 'carrier', HOUR - 1), 0);
    expect(moderation.report(from('e', 'elsewhere', 0), 0)).toBe('stored');
    expect(moderation.report(from('f', 'third', 0), 0)).toBe('banned');
  });

  it('are let past an address ban only after a day', () => {
    const now = 48 * HOUR;
    const report = {
      ...from('a', 'a', 0),
      accused: { device: 'x', ipHash: hashIp('test', '5.5.5.5') },
    };
    moderation.report(report, now);
    moderation.banFromReport(moderation.reports()[0]!.id, 1, now);
    const arrive = (issuedAt: number) => {
      const p = new Person('5.5.5.5').hello(issueToken('test', issuedAt).token, now);
      hub.disconnect(p.client!, now);
      return p.last('banned') === undefined;
    };
    expect(arrive(now - 24 * HOUR)).toBe(true);
    expect(arrive(now - 23 * HOUR)).toBe(false);
  });

  it('can return to report someone from an address banned meanwhile', () => {
    const now = 48 * HOUR;
    const { a, b, match } = pair(now);
    const back = (p: Person) => new Person('5.5.5.5').hello(p.last('welcome')!.token, now);
    const accuse = (device: string) =>
      moderation.report(
        { ...from('r', 'r', 0), accused: { device, ipHash: hashIp('test', '5.5.5.5') } },
        now,
      );
    accuse('x');
    moderation.banFromReport(moderation.reports()[0]!.id, 1, now);

    const again = back(a).send({ t: 'report', match, reason: 'spam' }, now);
    expect(again.last('banned')).toBeUndefined();
    expect(again.last('reported')?.match).toBe(match);

    accuse(b.client!.device!);
    moderation.banFromReport(
      moderation.reports().find((r) => r.accused.device === b.client!.device)!.id,
      1,
      now,
    );
    expect(back(b).last('banned')).toBeDefined();
  });
});

describe('Moderation storage', () => {
  const accused = { device: 'd', ipHash: 'h' };
  const input = {
    reason: 'spam',
    reporter: { device: 'r', ipHash: 'r', knownForMs: 0 },
    accused,
    lastedMs: 60_000,
    chat: [],
  } as const;

  it('shortens long chats without losing lines', () => {
    const chat = Array.from({ length: 200 }, () => ({
      from: 'accused' as const,
      text: 'x'.repeat(500),
    }));
    moderation.report({ ...input, chat }, 0);
    const stored = moderation.reports()[0]!.chat;
    expect(stored).toHaveLength(200);
    expect(stored.reduce((n, l) => n + l.text.length, 0)).toBeLessThan(21_000);
  });

  it('limits one browser, and only for an hour', () => {
    const send = (at: number) => moderation.report({ ...input, chat: [] }, at);
    for (let i = 0; i < 20; i++) expect(send(0)).not.toBe('full');
    expect(send(1)).toBe('full');
    expect(send(3_600_000)).not.toBe('full');
  });

  // It writes the whole file 1,200 times, which takes over 5 seconds on a slow disk.
  it('keeps real reports through a flood from the same address', { timeout: 30_000 }, () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const chat = [{ from: 'accused' as const, text: 'hey' }];
    const send = (device: string, accusedIp: string, lastedMs: number) =>
      moderation.report(
        {
          ...input,
          chat,
          lastedMs,
          reporter: { device, ipHash: 'carrier', knownForMs: 0 },
          accused: { device: `about ${device}`, ipHash: accusedIp },
        },
        0,
      );
    const find = (device: string) => moderation.reports().find((r) => r.reporter.device === device);
    const flood = (name: string) => {
      for (let i = 0; i < 600; i++) send(`${name}${i}`, 'carrier', 100);
    };

    flood('a');
    expect(send('victim', 'elsewhere', 30_000)).toBe('stored');
    expect(send('neighbour', 'carrier', 30_000)).toBe('stored');
    flood('b');
    expect(find('victim')!.chat).toEqual(chat);
    expect(find('neighbour')).toMatchObject({ chat: [], chatDropped: true });
    expect(moderation.reports()).toHaveLength(501);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('still bans when the disk refuses the file', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mkdirSync(join(dir, 'moderation.json.tmp')); // A folder in the way makes the write fail.
    for (const r of ['1', '2', '3']) {
      moderation.report(
        { ...input, reporter: { device: r, ipHash: r, knownForMs: 0 }, chat: [] },
        0,
      );
    }
    expect(moderation.bannedUntil(accused, 1)).not.toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('survives a restart and forgets old reports', () => {
    moderation.report({ ...input, chat: [] }, 1_000);
    const [{ id } = { id: '' }] = moderation.reports();
    moderation.banFromReport(id, 48, 1_000);

    const reopened = new Moderation(dir, 3, 2_000);
    expect(reopened.reports()).toHaveLength(1);
    expect(reopened.bannedUntil(accused, 2_000)).toBe(1_000 + 48 * 3_600_000);
    reopened.unbanFromReport(id);
    expect(reopened.bannedUntil(accused, 2_000)).toBeNull();
    reopened.prune(1_000 + REPORT_RETENTION_MS);
    expect(reopened.reports()).toHaveLength(0);
  });
});
