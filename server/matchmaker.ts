import type { Interest, Profile } from '../shared/protocol.ts';

export interface Candidate {
  /** Stable per browser, so skipping someone sticks even after they reconnect. */
  device: string;
  profile: Profile;
}

interface Waiting<T> {
  who: T;
  since: number;
}

const RECENT_MS = 5 * 60_000;
/** After this long, take anyone we are allowed to: a small island has small queues. */
export const RELAX_AFTER_MS = 8_000;

/** Enough for years of an island's grudges, and a limit on what a script can fill. */
const MAX_BLOCKS = 100_000;

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export const sharedInterests = (a: Profile, b: Profile): Interest[] =>
  a.interests.filter((i) => b.interests.includes(i));

/**
 * Pairs waiting people. A pair must share a language and must not have met in the
 * last five minutes; among those, more shared interests win, then the longest wait.
 * Both rules relax once either person has waited RELAX_AFTER_MS. Blocks never relax.
 *
 * The waiting list with a "not again so soon" rule follows gnuns/omigo (MIT).
 */
export class Matchmaker<T extends Candidate> {
  #queue: Waiting<T>[] = [];
  #recent = new Map<string, number>();
  #blocked = new Set<string>();

  get waiting(): number {
    return this.#queue.length;
  }

  add(who: T, now: number): void {
    if (!this.#queue.some((w) => w.who === who)) this.#queue.push({ who, since: now });
  }

  remove(who: T): void {
    this.#queue = this.#queue.filter((w) => w.who !== who);
  }

  block(a: string, b: string): void {
    this.#blocked.add(pairKey(a, b));
    if (this.#blocked.size > MAX_BLOCKS) {
      const [oldest] = this.#blocked;
      this.#blocked.delete(oldest!);
    }
  }

  blocked(a: string, b: string): boolean {
    return this.#blocked.has(pairKey(a, b));
  }

  /** Removes and returns every pair that can be made right now. */
  match(now: number): [T, T][] {
    for (const [key, at] of this.#recent) if (now - at > RECENT_MS) this.#recent.delete(key);

    const pairs: [T, T][] = [];
    const taken = new Set<T>();
    for (const [i, first] of this.#queue.entries()) {
      if (taken.has(first.who)) continue;
      let best: Waiting<T> | undefined;
      let bestScore = -1;
      for (const second of this.#queue.slice(i + 1)) {
        if (taken.has(second.who)) continue;
        const score = this.#score(first, second, now);
        if (score > bestScore) [best, bestScore] = [second, score];
      }
      if (!best) continue;
      taken.add(first.who).add(best.who);
      this.#recent.set(pairKey(first.who.device, best.who.device), now);
      pairs.push([first.who, best.who]);
    }
    if (taken.size) this.#queue = this.#queue.filter((w) => !taken.has(w.who));
    return pairs;
  }

  /** -1 means the two must not be paired. */
  #score(a: Waiting<T>, b: Waiting<T>, now: number): number {
    if (a.who.device === b.who.device) return -1;
    const key = pairKey(a.who.device, b.who.device);
    if (this.#blocked.has(key)) return -1;

    const relaxed = now - Math.min(a.since, b.since) >= RELAX_AFTER_MS;
    const speaks = a.who.profile.langs.some((l) => b.who.profile.langs.includes(l));
    const met = this.#recent.has(key);
    if (!relaxed && (!speaks || met)) return -1;

    const interests = sharedInterests(a.who.profile, b.who.profile).length;
    return interests + (speaks ? 20 : 0) + (met ? 0 : 40);
  }
}
