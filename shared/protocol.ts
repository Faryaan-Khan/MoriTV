/** Everything the browser and the server say to each other over the WebSocket. */

export const LANGS = ['mfe', 'fr', 'en'] as const;
export type Lang = (typeof LANGS)[number];

/** The nine districts of Mauritius island, the outer islands, and the diaspora. */
export const PLACES = [
  'black-river',
  'flacq',
  'grand-port',
  'moka',
  'pamplemousses',
  'plaines-wilhems',
  'port-louis',
  'riviere-du-rempart',
  'savanne',
  'rodrigues',
  'agalega',
  'diaspora',
] as const;
export type Place = (typeof PLACES)[number];

export const INTERESTS = [
  'music',
  'football',
  'food',
  'beach',
  'hiking',
  'gaming',
  'movies',
  'study',
  'tech',
  'travel',
] as const;
export type Interest = (typeof INTERESTS)[number];

export const REPORT_REASONS = [
  'minor',
  'sexual',
  'harassment',
  'hate',
  'blackmail',
  'spam',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const MAX_CHAT_LENGTH = 500;
export const MAX_DETAILS_LENGTH = 500;

export type Signal =
  | { kind: 'offer' | 'answer'; sdp: string }
  | { kind: 'ice'; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

export interface Profile {
  langs: Lang[];
  interests: Interest[];
  /** Only sent, and only shown to the other person, when the user picks one. */
  place?: Place;
}

export type ClientMessage =
  | { t: 'hello'; adult: true; profile: Profile; token?: string }
  | { t: 'next' }
  | { t: 'stop' }
  | { t: 'signal'; match: string; signal: Signal }
  | { t: 'chat'; match: string; text: string }
  | { t: 'block'; match: string }
  | { t: 'report'; match: string; reason: ReportReason; details?: string };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type ErrorCode = 'bad-message' | 'hello-first' | 'too-fast' | 'too-many-connections';

export type ServerMessage =
  | { t: 'welcome'; token: string; iceServers: IceServer[]; relayOnly: boolean; online: number }
  | { t: 'online'; count: number }
  | { t: 'waiting' }
  | {
      t: 'matched';
      match: string;
      /** The initiator creates the WebRTC offer. */
      initiator: boolean;
      interests: Interest[];
      place?: Place;
    }
  | { t: 'signal'; match: string; signal: Signal }
  | { t: 'chat'; match: string; text: string }
  | { t: 'ended'; match: string }
  | { t: 'reported'; match: string }
  /** The match is too old, or from before a restart. */
  | { t: 'report-failed'; match: string }
  | { t: 'banned'; until: number }
  | { t: 'error'; code: ErrorCode };

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null;
const isString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

function subset<T extends string>(list: readonly T[], v: unknown): T[] | null {
  if (!Array.isArray(v) || v.length > list.length) return null;
  if (!v.every((item) => isOneOf(list, item))) return null;
  return [...new Set(v as T[])];
}

function parseSignal(v: unknown): Signal | null {
  if (!isObject(v)) return null;
  if ((v.kind === 'offer' || v.kind === 'answer') && isString(v.sdp, 32_000)) {
    return { kind: v.kind, sdp: v.sdp };
  }
  if (v.kind === 'ice' && isString(v.candidate, 1_000)) {
    return {
      kind: 'ice',
      candidate: v.candidate,
      sdpMid: isString(v.sdpMid, 64) ? v.sdpMid : null,
      sdpMLineIndex: Number.isInteger(v.sdpMLineIndex) ? (v.sdpMLineIndex as number) : null,
    };
  }
  return null;
}

/** Checks an untrusted frame. Returns null for anything that is not exactly a ClientMessage. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(v)) return null;

  if (v.t === 'next' || v.t === 'stop') return { t: v.t };

  if (v.t === 'hello') {
    if (v.adult !== true || !isObject(v.profile)) return null;
    const langs = subset(LANGS, v.profile.langs);
    const interests = subset(INTERESTS, v.profile.interests);
    if (!langs?.length || !interests) return null;
    const profile: Profile = { langs, interests };
    if (isOneOf(PLACES, v.profile.place)) profile.place = v.profile.place;
    return isString(v.token, 200)
      ? { t: 'hello', adult: true, profile, token: v.token }
      : { t: 'hello', adult: true, profile };
  }

  if (!isString(v.match, 64)) return null;
  const match = v.match;
  switch (v.t) {
    case 'signal': {
      const signal = parseSignal(v.signal);
      return signal && { t: 'signal', match, signal };
    }
    case 'chat': {
      if (!isString(v.text, MAX_CHAT_LENGTH)) return null;
      const text = v.text.trim();
      return text ? { t: 'chat', match, text } : null;
    }
    case 'block':
      return { t: 'block', match };
    case 'report':
      if (!isOneOf(REPORT_REASONS, v.reason)) return null;
      return isString(v.details, MAX_DETAILS_LENGTH) && v.details.trim()
        ? { t: 'report', match, reason: v.reason, details: v.details.trim() }
        : { t: 'report', match, reason: v.reason };
    default:
      return null;
  }
}
