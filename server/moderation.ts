import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReportReason } from '../shared/protocol.ts';

export interface Person {
  device: string;
  ipHash: string;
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
  reporter: Person;
  accused: Person;
  chat: ChatLine[];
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

/** Reports and bans, kept in one small JSON file so a self-hoster needs no database. */
export class Moderation {
  #file: string;
  #reportsToBan: number;
  #reports: Report[] = [];
  /** `device:<id>` or `ip:<hash>` to the time the ban ends. */
  #bans = new Map<string, number>();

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

  /** Stores a report. Returns true when it is the one that gets the accused banned. */
  report(input: Omit<Report, 'id' | 'at'>, now: number): boolean {
    this.#reports.push({ id: randomUUID(), at: now, ...input });
    // Count reporters by address, not by device: one person can open many browsers.
    const reporters = new Set(
      this.#reports
        .filter((r) => r.accused.device === input.accused.device && now - r.at < DAY)
        .map((r) => r.reporter.ipHash),
    );
    const alreadyBanned = this.bannedUntil({ ...input.accused, ipHash: null }, now) !== null;
    const ban = reporters.size >= this.#reportsToBan && !alreadyBanned;
    if (ban) this.#ban(input.accused, now, AUTO_BAN_MS);
    this.#save();
    return ban;
  }

  /** Newest first. */
  reports(): Report[] {
    return this.#reports.toReversed();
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
