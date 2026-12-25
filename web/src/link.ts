import type { ClientMessage, Profile, ServerMessage } from '../../shared/protocol.ts';

const TOKEN_KEY = 'moritv.token';
const ONE_REPORT_TIMEOUT_MS = 10_000;
/** A little less than the server allows. */
export const REPORTABLE_FOR_MS = 9 * 60_000;

/** One stranger, or one person in a room or broadcast. */
export type Target = { match: string } | { space: string; member: string };
export type Accusation = ClientMessage & { t: 'report' | 'block' | 'space-report' | 'space-block' };
type Answer = 'reported' | 'report-failed';

const keyOf = (about: Target) =>
  'match' in about ? about.match : `${about.space}/${about.member}`;
const isReport = (m: Accusation) => m.t === 'report' || m.t === 'space-report';

/** Reads the server's answer to a report about anyone, anywhere. */
function readAnswer(m: ServerMessage): { answer: Answer; key: string } | null {
  switch (m.t) {
    case 'reported':
    case 'report-failed':
      return { answer: m.t, key: keyOf(m) };
    case 'space-reported':
      return { answer: 'reported', key: keyOf(m) };
    case 'space-report-failed':
      return { answer: 'report-failed', key: keyOf(m) };
    default:
      return null;
  }
}

const openSocket = () =>
  new WebSocket(`${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}/ws`);

function hello(profile: Profile): ClientMessage {
  const token = localStorage.getItem(TOKEN_KEY);
  return { t: 'hello', adult: true, profile, ...(token ? { token } : {}) };
}

/** Sends one report without joining anything. Resolves to whether the server took it. */
export function accuseOnce(profile: Profile, message: Accusation): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = openSocket();
    const finish = (sent: boolean) => {
      clearTimeout(timer);
      ws.onclose = null;
      ws.close();
      resolve(sent);
    };
    const timer = setTimeout(() => finish(false), ONE_REPORT_TIMEOUT_MS);
    ws.onopen = () => ws.send(JSON.stringify(hello(profile)));
    ws.onclose = () => finish(false);
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data as string) as ServerMessage;
      if (msg.t === 'welcome') {
        ws.send(JSON.stringify(message));
        if (!isReport(message)) finish(true); // Blocks are not answered.
      }
      const reply = readAnswer(msg);
      if (reply) finish(reply.answer === 'reported');
    };
  });
}

export type Welcome = Extract<ServerMessage, { t: 'welcome' }>;

export interface LinkEvents {
  /** Connected and let in. Also called again after a lost connection comes back. */
  welcome(message: Welcome): void;
  message(message: ServerMessage): void;
  /** The server took a report, or could not. */
  answered(answer: Answer): void;
  offline(): void;
}

/**
 * The WebSocket to the server: says hello, remembers this browser, reconnects, and makes
 * sure that reports arrive.
 */
export class Link {
  #profile: Profile;
  #events: LinkEvents;
  #ws: WebSocket | null = null;
  #retry = 0;
  #retryTimer = 0;
  #closed = false;
  /** Reports the server has not answered. Sent again after a reconnect. */
  #reports = new Map<string, Accusation>();

  constructor(profile: Profile, events: LinkEvents) {
    this.#profile = profile;
    this.#events = events;
    this.#open();
  }

  send(message: ClientMessage): void {
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message));
  }

  accuse(message: Accusation): void {
    if (isReport(message)) this.#reports.set(keyOf(message), message);
    this.send(message);
  }

  /** Returns false if a report could not be sent. */
  close(): boolean {
    const allSent = this.#reports.size === 0 || this.#ws?.readyState === WebSocket.OPEN;
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    this.#ws?.close();
    return allSent;
  }

  #open(): void {
    const ws = openSocket();
    this.#ws = ws;
    ws.onopen = () => this.send(hello(this.#profile));
    ws.onmessage = (e) => {
      if (this.#closed) return;
      const message = JSON.parse(e.data as string) as ServerMessage;
      if (message.t === 'welcome') {
        this.#retry = 0;
        localStorage.setItem(TOKEN_KEY, message.token);
        for (const report of this.#reports.values()) this.send(report);
        return this.#events.welcome(message);
      }
      const reply = readAnswer(message);
      if (!reply) return this.#events.message(message);
      this.#reports.delete(reply.key);
      this.#events.answered(reply.answer);
    };
    ws.onclose = () => {
      if (this.#closed) return;
      this.#events.offline();
      const wait = Math.min(15_000, 1_000 * 2 ** this.#retry++) * (0.5 + Math.random() / 2);
      this.#retryTimer = window.setTimeout(() => this.#open(), wait);
    };
  }
}
