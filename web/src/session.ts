import type {
  ClientMessage,
  IceServer,
  Profile,
  ServerMessage,
  Signal,
} from '../../shared/protocol.ts';

const TOKEN_KEY = 'moritv.token';
const CONNECT_TIMEOUT_MS = 20_000;
const MAX_VIDEO_BITRATE = 1_500_000;
/** A little less than the server allows. */
const REPORTABLE_FOR_MS = 9 * 60_000;
const LOBBY_REPORT_TIMEOUT_MS = 10_000;

export type Matched = Extract<ServerMessage, { t: 'matched' }>;

export interface PastMatch {
  match: string;
  endedAt: number;
}

export const untilTooLate = (past: PastMatch) =>
  Math.max(0, past.endedAt + REPORTABLE_FOR_MS - Date.now());

export const canReport = (past: PastMatch | null): past is PastMatch =>
  past !== null && untilTooLate(past) > 0;

const openSocket = () =>
  new WebSocket(`${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}/ws`);

function hello(profile: Profile): ClientMessage {
  const token = localStorage.getItem(TOKEN_KEY);
  return { t: 'hello', adult: true, profile, ...(token ? { token } : {}) };
}

/** Sends one report without starting a chat. Resolves to whether the server took it. */
export function reportFromLobby(profile: Profile, report: Accusation): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = openSocket();
    const finish = (sent: boolean) => {
      clearTimeout(timer);
      ws.onclose = null;
      ws.close();
      resolve(sent);
    };
    const timer = setTimeout(() => finish(false), LOBBY_REPORT_TIMEOUT_MS);
    ws.onopen = () => ws.send(JSON.stringify(hello(profile)));
    ws.onclose = () => finish(false);
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data as string) as ServerMessage;
      if (msg.t === 'welcome') {
        ws.send(JSON.stringify(report));
        if (report.t === 'block') finish(true); // Blocks are not answered.
      }
      if (msg.t === 'reported') finish(true);
      if (msg.t === 'report-failed') finish(false);
    };
  });
}

export type Accusation = ClientMessage & { t: 'report' | 'block' };

export interface SessionEvents {
  online(count: number): void;
  searching(): void;
  matched(info: Matched): void;
  stream(stream: MediaStream): void;
  connected(): void;
  chat(text: string): void;
  ended(why: 'left' | 'failed'): void;
  offline(): void;
  notice(kind: 'reported' | 'report-failed' | 'too-fast' | 'too-many-connections'): void;
  banned(until: number): void;
}

/** Keeps calls affordable on mobile data and on the server that relays them. */
async function capVideo(pc: RTCPeerConnection): Promise<void> {
  const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
  if (!sender) return;
  const params = sender.getParameters();
  for (const e of params.encodings) e.maxBitrate = MAX_VIDEO_BITRATE;
  await sender.setParameters(params).catch(() => undefined);
}

/** One visit: a WebSocket to the server and, while matched, a peer connection. */
export class Session {
  #events: SessionEvents;
  #profile: Profile;
  #media: MediaStream;
  #ws: WebSocket | null = null;
  #pc: RTCPeerConnection | null = null;
  #rtcConfig: RTCConfiguration = {};
  #pendingIce: RTCIceCandidateInit[] = [];
  #signals: Promise<void> = Promise.resolve();
  #timeout = 0;
  #retry = 0;
  #retryTimer = 0;
  #closed = false;
  #match: string | null = null;
  /** Whether the two people in this match have seen or read anything of each other. */
  #met = false;
  #previous: PastMatch | null;
  /** Reports the server has not confirmed. Sent again after a reconnect. */
  #reports = new Map<string, ClientMessage & { t: 'report' }>();

  constructor(
    profile: Profile,
    media: MediaStream,
    events: SessionEvents,
    previous: PastMatch | null,
  ) {
    this.#previous = previous;
    this.#profile = profile;
    this.#media = media;
    this.#events = events;
    this.#open();
  }

  get current(): string | null {
    return this.#match;
  }

  /** The match before, for as long as it can be reported: people often leave right after. */
  get previous(): PastMatch | null {
    return canReport(this.#previous) ? this.#previous : null;
  }

  next(): void {
    this.#endMatch();
    this.#send({ t: 'next' });
  }

  chat(text: string): boolean {
    if (!this.#match) return false;
    this.#send({ t: 'chat', match: this.#match, text });
    return true;
  }

  accuse(message: Accusation): void {
    if (message.t === 'report') this.#reports.set(message.match, message);
    this.#send(message);
    this.#forget(message.match);
  }

  /** Returns false if a report could not be sent. */
  close(): boolean {
    const allSent = this.#reports.size === 0 || this.#ws?.readyState === WebSocket.OPEN;
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    this.#endMatch();
    this.#ws?.close();
    return allSent;
  }

  #open(): void {
    const ws = openSocket();
    this.#ws = ws;
    ws.onopen = () => {
      this.#send(hello(this.#profile));
    };
    ws.onmessage = (e) => this.#receive(JSON.parse(e.data as string) as ServerMessage);
    ws.onclose = () => {
      this.#endMatch();
      if (this.#closed) return;
      this.#events.offline();
      const wait = Math.min(15_000, 1_000 * 2 ** this.#retry++) * (0.5 + Math.random() / 2);
      this.#retryTimer = window.setTimeout(() => this.#open(), wait);
    };
  }

  #send(message: ClientMessage): void {
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message));
  }

  #receive(msg: ServerMessage): void {
    switch (msg.t) {
      case 'welcome':
        this.#retry = 0;
        localStorage.setItem(TOKEN_KEY, msg.token);
        this.#rtcConfig = {
          iceServers: msg.iceServers as IceServer[],
          iceTransportPolicy: msg.relayOnly ? 'relay' : 'all',
        };
        this.#events.online(msg.online);
        for (const report of this.#reports.values()) this.#send(report);
        return this.next();
      case 'online':
        return this.#events.online(msg.count);
      case 'waiting':
        return this.#events.searching();
      case 'matched':
        return this.#startMatch(msg);
      case 'signal': {
        if (msg.match !== this.#match) return;
        // One at a time: an ICE candidate must not overtake the offer before it.
        const pc = this.#pc!;
        this.#signals = this.#signals
          .then(() => (pc === this.#pc ? this.#onSignal(pc, msg.match, msg.signal) : undefined))
          .catch(() => {
            if (pc === this.#pc) this.#fail();
          });
        return;
      }
      case 'chat':
        if (msg.match !== this.#match) return;
        this.#met = true;
        return this.#events.chat(msg.text);
      case 'ended':
        if (msg.match !== this.#match) return;
        this.#endMatch();
        return this.#events.ended('left');
      case 'reported':
      case 'report-failed':
        this.#reports.delete(msg.match);
        return this.#events.notice(msg.t);
      case 'banned':
        this.close();
        return this.#events.banned(msg.until);
      case 'error':
        if (msg.code === 'too-many-connections') this.close();
        if (msg.code === 'too-fast' || msg.code === 'too-many-connections') {
          this.#events.notice(msg.code);
        }
    }
  }

  #startMatch(info: Matched): void {
    this.#endMatch();
    this.#match = info.match;
    this.#events.matched(info);

    const pc = new RTCPeerConnection(this.#rtcConfig);
    this.#pc = pc;
    for (const track of this.#media.getTracks()) pc.addTrack(track, this.#media);
    pc.ontrack = (e) => e.streams[0] && this.#events.stream(e.streams[0]);
    pc.onicecandidate = ({ candidate: c }) => {
      if (!c) return;
      this.#signal(info.match, {
        kind: 'ice',
        candidate: c.candidate,
        sdpMid: c.sdpMid,
        sdpMLineIndex: c.sdpMLineIndex,
      });
    };
    pc.onconnectionstatechange = () => {
      if (pc !== this.#pc) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(this.#timeout);
        this.#met = true;
        void capVideo(pc);
        this.#events.connected();
      }
      if (pc.connectionState === 'failed') this.#fail();
    };
    this.#timeout = window.setTimeout(() => this.#fail(), CONNECT_TIMEOUT_MS);

    if (info.initiator) {
      void pc
        .setLocalDescription()
        .then(() => {
          this.#signal(info.match, { kind: 'offer', sdp: pc.localDescription!.sdp });
        })
        .catch(() => pc === this.#pc && this.#fail());
    }
  }

  async #onSignal(pc: RTCPeerConnection, match: string, signal: Signal): Promise<void> {
    if (signal.kind === 'ice') {
      const candidate = {
        candidate: signal.candidate,
        sdpMid: signal.sdpMid,
        sdpMLineIndex: signal.sdpMLineIndex,
      };
      if (pc.remoteDescription) await pc.addIceCandidate(candidate);
      else this.#pendingIce.push(candidate);
      return;
    }
    await pc.setRemoteDescription({ type: signal.kind, sdp: signal.sdp });
    for (const candidate of this.#pendingIce.splice(0)) await pc.addIceCandidate(candidate);
    if (signal.kind === 'offer') {
      await pc.setLocalDescription();
      this.#signal(match, { kind: 'answer', sdp: pc.localDescription!.sdp });
    }
  }

  #signal(match: string, signal: Signal): void {
    if (match === this.#match) this.#send({ t: 'signal', match, signal });
  }

  #fail(): void {
    if (!this.#match) return;
    this.#endMatch();
    // Tell the server too, so the other side is not left waiting for us.
    this.#send({ t: 'stop' });
    this.#events.ended('failed');
  }

  /** Someone reported or blocked is dealt with, so do not offer them again. */
  #forget(match: string): void {
    if (match === this.#match) this.#endMatch();
    if (match === this.#previous?.match) this.#previous = null;
  }

  #endMatch(): void {
    // Someone who left before anything arrived is not "the person before" to anybody.
    if (this.#match && this.#met) this.#previous = { match: this.#match, endedAt: Date.now() };
    clearTimeout(this.#timeout);
    this.#pc?.close();
    this.#pc = null;
    this.#pendingIce = [];
    this.#match = null;
    this.#met = false;
  }
}
