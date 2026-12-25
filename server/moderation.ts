import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReportReason, SpaceKind } from '../shared/protocol.ts';

export interface Person {
  device: string;
  ipHash: string;
}

export interface Reporter extends Person {
  /** How long this browser had been known when it reported. New ids are free to make. */
  knownForMs: number;
}

export interface ChatLine {
  from: 'reporter' | 'accused';
  text: string;
}

export interface Report {
  id: string;
  at: number;
  reason: ReportReason;
  details?: string;
  reporter: Reporter;
  accused: Person;
  /** How long the two were together. */
  lastedMs: number;
  chat: ChatLine[];
  /** Too many reports between these two addresses for this chat to be stored. */
  chatDropped?: true;
  /** Not set for one-to-one chats. */
  where?: SpaceKind;
  /** The title of the broadcast, when its broadcaster was reported. */
  title?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const REPORT_RETENTION_MS = 90 * DAY;
const AUTO_BAN_MS = DAY;
/**
 * Much shorter than a device ban: mobile networks put many unrelated people behind one
 * address. It only has to outlast someone clearing their browser and coming straight back.
 */
const IP_BAN_MS = HOUR;

const REPORTS_PER_BROWSER_PER_HOUR = 20;
/**
 * Browsers are free to make, so a flood is also limited by address. The limits are for one
 * address reporting another: many strangers share a mobile address, and a flood between
 * someone's own browsers must not cost the others their reports. Past the first two limits
 * the chat text is left out, and past the last one a new report replaces an older one.
 */
const CHATS_PER_PAIR_PER_HOUR = 60;
const CHATS_PER_PAIR_PER_DAY = 200;
const REPORTS_PER_PAIR_PER_DAY = 500;
/** Scripts report at once. Real people take longer, so theirs are replaced last. */
const HASTY_MS = 5_000;
const CHAT_CHARS_STORED = 20_000;

/** Shortens the longest messages, never dropping a line, until the chat fits. */
function trimChat(chat: ChatLine[]): ChatLine[] {
  let limit = 500;
  const size = () => chat.reduce((n, l) => n + Math.min(l.text.length, limit), 0);
  while (size() > CHAT_CHARS_STORED) limit = Math.floor(limit * 0.8);
  return chat.map((l) =>
    l.text.length > limit ? { ...l, text: `${l.text.slice(0, limit)}…` } : l,
  );
}

/** From this age a browser counts as a reporter of its own, not only as its address. */
const OWN_REPORTER_AFTER_MS = HOUR;
/** How many of those one address can add, so no single address reaches a ban by itself. */
const REPORTERS_PER_ADDRESS = 2;
/** From this age a browser is let past an address ban. */
export const TRUSTED_AFTER_MS = DAY;

/** Reports and bans, kept in one small JSON file so a self-hoster needs no database. */
export class Moderation {
  #file: string;
  #reportsToBan: number;
  #reports: Report[] = [];
  /** `device:<id>` or `ip:<hash>` to the time the ban ends. */
  #bans = new Map<string, number>();
  #warnedAt = -Infinity;

  constructor(dataDir: string, reportsToBan: number, now = Date.now()) {
    mkdirSync(dataDir, { recursive: true });
    this.#file = join(dataDir, 'moderation.json');
    this.#reportsToBan = reportsToBan;
    let saved: string | undefined;
    try {
      saved = readFileSync(this.#file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (saved) {
      const data = JSON.parse(saved) as { reports: Report[]; bans: Record<string, number> };
      this.#reports = data.reports;
      this.#bans = new Map(Object.entries(data.bans));
      this.prune(now);
    }
  }

  /** Pass a null ipHash to check only the device. */
  bannedUntil(who: { device: string; ipHash: string | null }, now: number): number | null {
    const until = Math.max(
      this.#bans.get(`device:${who.device}`) ?? 0,
      who.ipHash === null ? 0 : (this.#bans.get(`ip:${who.ipHash}`) ?? 0),
    );
    return until > now ? until : null;
  }

  /**
   * Stores a report and says whether it got the accused banned, or 'full' if this browser has
   * sent so many that they can only be noise.
   */
  report(input: Omit<Report, 'id' | 'at'>, now: number): 'stored' | 'banned' | 'full' {
    const { reporter, accused } = input;
    const today = this.#reports.filter((r) => now - r.at < DAY);
    const own = today.filter((r) => r.reporter.device === reporter.device && now - r.at < HOUR);
    if (own.length >= REPORTS_PER_BROWSER_PER_HOUR) return 'full';

    const pair = today.filter(
      (r) => r.reporter.ipHash === reporter.ipHash && r.accused.ipHash === accused.ipHash,
    );
    const keepChat =
      pair.length < CHATS_PER_PAIR_PER_DAY &&
      pair.filter((r) => now - r.at < HOUR).length < CHATS_PER_PAIR_PER_HOUR;
    if (pair.length >= REPORTS_PER_PAIR_PER_DAY) this.#makeRoom(pair, now);
    this.#reports.push({
      id: randomUUID(),
      at: now,
      ...input,
      ...(keepChat ? { chat: trimChat(input.chat) } : { chat: [], chatDropped: true }),
    });
    const alreadyBanned = this.bannedUntil({ ...input.accused, ipHash: null }, now) !== null;
    const ban =
      this.#countReporters(input.accused.device, now) >= this.#reportsToBan && !alreadyBanned;
    if (ban) this.#ban(input.accused, now, AUTO_BAN_MS);
    this.#save();
    return ban ? 'banned' : 'stored';
  }

  /** Drops the report that is most likely noise: hasty, then without its chat, then oldest. */
  #makeRoom(pair: Report[], now: number): void {
    const noise = (r: Report) => (r.lastedMs < HASTY_MS ? 2 : 0) + (r.chatDropped ? 1 : 0);
    const drop = pair.reduce((a, b) => (noise(b) > noise(a) ? b : a));
    this.#reports.splice(this.#reports.indexOf(drop), 1);
    if (now - this.#warnedAt < HOUR) return;
    this.#warnedAt = now;
    console.warn('Very many reports between two addresses. Older ones are being replaced.');
  }

  /**
   * Newest first. `reportsAgainst` counts every report kept about the same browser. A high
   * number without a ban means many people on one network, which needs a human decision.
   */
  reports(): (Report & { reportsAgainst: number })[] {
    const against = new Map<string, number>();
    for (const { accused } of this.#reports) {
      against.set(accused.device, (against.get(accused.device) ?? 0) + 1);
    }
    return this.#reports
      .map((r) => ({ ...r, reportsAgainst: against.get(r.accused.device)! }))
      .toReversed();
  }

  /** Bans the person a report was about. Returns them, or null if there is no such report. */
  banFromReport(id: string, hours: number, now: number): Person | null {
    const report = this.#reports.find((r) => r.id === id);
    if (!report) return null;
    this.#ban(report.accused, now, hours * HOUR);
    this.#save();
    return report.accused;
  }

  unbanFromReport(id: string): Person | null {
    const report = this.#reports.find((r) => r.id === id);
    if (!report) return null;
    this.#bans.delete(`device:${report.accused.device}`);
    this.#bans.delete(`ip:${report.accused.ipHash}`);
    this.#save();
    return report.accused;
  }

  prune(now: number): void {
    const reports = this.#reports.filter((r) => now - r.at < REPORT_RETENTION_MS);
    const bans = [...this.#bans].filter(([, until]) => until > now);
    if (reports.length === this.#reports.length && bans.length === this.#bans.size) return;
    this.#reports = reports;
    this.#bans = new Map(bans);
    this.#save();
  }

  /**
   * Different people who reported this browser in the last day. Mobile networks put many
   * people behind one address, but one person can also open many browsers, so an address
   * counts as one, or as two when established browsers on it agree.
   */
  #countReporters(device: string, now: number): number {
    const byAddress = new Map<string, Set<string>>();
    for (const { at, accused, reporter } of this.#reports) {
      if (accused.device !== device || now - at >= DAY) continue;
      const own = byAddress.get(reporter.ipHash) ?? new Set();
      byAddress.set(reporter.ipHash, own);
      if (reporter.knownForMs >= OWN_REPORTER_AFTER_MS) own.add(reporter.device);
    }
    let count = 0;
    for (const own of byAddress.values()) {
      count += Math.min(REPORTERS_PER_ADDRESS, Math.max(1, own.size));
    }
    return count;
  }

  #ban(who: Person, now: number, ms: number): void {
    this.#bans.set(`device:${who.device}`, now + ms);
    this.#bans.set(`ip:${who.ipHash}`, now + Math.min(ms, IP_BAN_MS));
  }

  #save(): void {
    // Write then rename, so a crash never leaves half a file behind.
    const data = JSON.stringify({ reports: this.#reports, bans: Object.fromEntries(this.#bans) });
    try {
      writeFileSync(`${this.#file}.tmp`, data, { mode: 0o600 });
      renameSync(`${this.#file}.tmp`, this.#file);
    } catch (err) {
      // A full disk must not end every call. The ban still works from memory, and the next
      // save writes everything again.
      console.error('Could not save reports and bans', err);
    }
  }
}
