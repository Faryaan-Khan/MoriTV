/** Everything the browser and the server say to each other over the WebSocket. */

export const LANGS = ['mfe', 'fr', 'en'] as const;
export type Lang = (typeof LANGS)[number];

/**
 * Parts of the country, kept this broad on purpose. Nobody shares anything more exact.
 * Agaléga is left out: a few hundred people live there, so naming it would say too much.
 */
export const REGIONS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
  'centre',
  'rodrigues',
] as const;
export type Region = (typeof REGIONS)[number];

/** Where someone is, as far as the other person is told. */
export interface Origin {
  /** Two letters, from ISO 3166. */
  country: string;
  /** Only in Mauritius, and only if they share their location. */
  region?: Region;
}

/**
 * The size of the blurred still that stands in for someone's video until the call connects:
 * so few dots that people are hard to recognise, whatever a modified browser puts in it.
 */
export const PREVIEW = { width: 20, height: 15 } as const;
const PREVIEW_BASE64_LENGTH = (PREVIEW.width * PREVIEW.height * 3 * 4) / 3;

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

export const MAX_TITLE_LENGTH = 60;

/** `group` is a video room of a few people. `live` is one person broadcasting to many. */
export type SpaceKind = 'group' | 'live';

/** Someone in a space. The id and name are made up for that visit and say nothing about them. */
export interface Member {
  id: string;
  name: string;
  from?: Origin;
}

export interface LiveSummary {
  id: string;
  title: string;
  viewers: number;
  langs: Lang[];
  from?: Origin;
}

/** `elsewhere`: the same browser went into a space in another tab. */
export type SpaceEnd = 'over' | 'left' | 'removed' | 'full' | 'elsewhere' | 'unavailable';

export type Signal =
  | { kind: 'offer' | 'answer'; sdp: string }
  | { kind: 'ice'; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

export interface Profile {
  langs: Lang[];
  interests: Interest[];
  /** Worked out in the browser, if the user lets it see where they are. */
  region?: Region;
}

export type ClientMessage =
  | { t: 'hello'; adult: true; profile: Profile; token?: string }
  | { t: 'next' }
  | { t: 'stop' }
  | { t: 'signal'; match: string; signal: Signal }
  | { t: 'preview'; match: string; pixels: string }
  | { t: 'chat'; match: string; text: string }
  | { t: 'block'; match: string }
  | { t: 'report'; match: string; reason: ReportReason; details?: string }
  | { t: 'group' }
  | { t: 'live-list' }
  | { t: 'live-start'; title: string }
  | { t: 'live-watch'; space: string }
  | { t: 'space-chat'; space: string; text: string }
  | { t: 'space-block'; space: string; member: string }
  | {
      t: 'space-report';
      space: string;
      member: string;
      reason: ReportReason;
      details?: string;
    };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type ErrorCode = 'bad-message' | 'hello-first' | 'too-fast' | 'too-many-connections';

export type ServerMessage =
  | {
      t: 'welcome';
      token: string;
      iceServers: IceServer[];
      relayOnly: boolean;
      online: number;
      /** What other people are told about where you are. */
      from?: Origin;
    }
  | { t: 'online'; count: number }
  | { t: 'waiting' }
  | {
      t: 'matched';
      match: string;
      /** The initiator creates the WebRTC offer. */
      initiator: boolean;
      interests: Interest[];
      from?: Origin;
    }
  /** Red, green and blue of every dot, row by row, in base64. */
  | { t: 'preview'; match: string; pixels: string }
  | { t: 'signal'; match: string; signal: Signal }
  | { t: 'chat'; match: string; text: string }
  | { t: 'ended'; match: string }
  | { t: 'reported'; match: string }
  /** The match is too old, or from before a restart. */
  | { t: 'report-failed'; match: string }
  | { t: 'banned'; until: number }
  | { t: 'live-list'; lives: LiveSummary[] }
  | {
      t: 'space';
      space: string;
      kind: SpaceKind;
      role: 'member' | 'host' | 'viewer';
      title: string;
      me: Member;
      /** Whose video to play. Ignore anyone else the media server lets in. */
      members: Member[];
      viewers: number;
      /** Where the media server is, and a pass that works for about a minute. */
      url: string;
      token: string;
    }
  | { t: 'space-members'; space: string; members: Member[]; viewers: number }
  | { t: 'space-chat'; space: string; from: Member; text: string }
  | { t: 'space-reported'; space: string; member: string }
  | { t: 'space-report-failed'; space: string; member: string }
  | { t: 'space-ended'; space: string; why: SpaceEnd }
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

function text(v: unknown, max: number): string | null {
  return isString(v, max) ? v.trim() || null : null;
}

function parseReport(v: Json): { reason: ReportReason; details?: string } | null {
  if (!isOneOf(REPORT_REASONS, v.reason)) return null;
  const details = text(v.details, MAX_DETAILS_LENGTH);
  return details ? { reason: v.reason, details } : { reason: v.reason };
}

function parseSpaceMessage(v: Json): ClientMessage | null {
  if (!isString(v.space, 64)) return null;
  const space = v.space;
  if (v.t === 'live-watch') return { t: 'live-watch', space };
  if (v.t === 'space-chat') {
    const line = text(v.text, MAX_CHAT_LENGTH);
    return line ? { t: 'space-chat', space, text: line } : null;
  }
  if (!isString(v.member, 64)) return null;
  if (v.t === 'space-block') return { t: 'space-block', space, member: v.member };
  if (v.t === 'space-report') {
    const report = parseReport(v);
    return report ? { t: 'space-report', space, member: v.member, ...report } : null;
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

  if (v.t === 'next' || v.t === 'stop' || v.t === 'group' || v.t === 'live-list') {
    return { t: v.t };
  }
  if (v.t === 'live-start') {
    const title = text(v.title, MAX_TITLE_LENGTH);
    return title ? { t: 'live-start', title } : null;
  }

  if (v.t === 'hello') {
    if (v.adult !== true || !isObject(v.profile)) return null;
    const langs = subset(LANGS, v.profile.langs);
    const interests = subset(INTERESTS, v.profile.interests);
    if (!langs?.length || !interests) return null;
    const profile: Profile = { langs, interests };
    if (isOneOf(REGIONS, v.profile.region)) profile.region = v.profile.region;
    return isString(v.token, 200)
      ? { t: 'hello', adult: true, profile, token: v.token }
      : { t: 'hello', adult: true, profile };
  }

  if (v.space !== undefined) return parseSpaceMessage(v);
  if (!isString(v.match, 64)) return null;
  const match = v.match;
  switch (v.t) {
    case 'signal': {
      const signal = parseSignal(v.signal);
      return signal && { t: 'signal', match, signal };
    }
    case 'preview':
      return isString(v.pixels, PREVIEW_BASE64_LENGTH) &&
        v.pixels.length === PREVIEW_BASE64_LENGTH &&
        /^[A-Za-z0-9+/]*$/.test(v.pixels)
        ? { t: 'preview', match, pixels: v.pixels }
        : null;
    case 'chat': {
      const line = text(v.text, MAX_CHAT_LENGTH);
      return line ? { t: 'chat', match, text: line } : null;
    }
    case 'block':
      return { t: 'block', match };
    case 'report': {
      const report = parseReport(v);
      return report ? { t: 'report', match, ...report } : null;
    }
    default:
      return null;
  }
}
