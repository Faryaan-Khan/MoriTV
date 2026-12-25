import type {
  ClientMessage,
  IceServer,
  Profile,
  ReportReason,
  ServerMessage,
  Signal,
} from '../../shared/protocol.ts';

const TOKEN_KEY = 'moritv.token';
const CONNECT_TIMEOUT_MS = 20_000;

export type Matched = Extract<ServerMessage, { t: 'matched' }>;

export interface SessionEvents {
  online(count: number): void;
  searching(): void;
  matched(info: Matched): void;
  stream(stream: MediaStream): void;
  connected(): void;
  chat(text: string): void;
  ended(why: 'left' | 'failed'): void;
  offline(): void;
  notice(kind: 'reported' | 'too-fast' | 'too-many-connections'): void;
  banned(until: number): void;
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
  /** Kept after a match ends, because people often report just after someone leaves. */
  lastMatch: string | null = null;

  constructor(profile: Profile, media: MediaStream, events: SessionEvents) {
    this.#profile = profile;
    this.#media = media;
    this.#events = events;
    this.#open();
  }

  get matched(): boolean {
    return this.#match !== null;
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

  report(match: string, reason: ReportReason, details: string): void {
    this.#send({ t: 'report', match, reason, ...(details ? { details } : {}) });
    if (match === this.#match) this.#endMatch();
  }

  block(match: string): void {
    this.#send({ t: 'block', match });
    if (match === this.#match) this.#endMatch();
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    this.#endMatch();
    this.#ws?.close();
  }

  #open(): void {
    const ws = new WebSocket(
      `${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}/ws`,
    );
    this.#ws = ws;
    ws.onopen = () => {
      const token = localStorage.getItem(TOKEN_KEY);
      this.#send({ t: 'hello', adult: true, profile: this.#profile, ...(token ? { token } : {}) });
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
        if (msg.match === this.#match) this.#events.chat(msg.text);
        return;
      case 'ended':
        if (msg.match !== this.#match) return;
        this.#endMatch();
        return this.#events.ended('left');
      case 'reported':
        return this.#events.notice('reported');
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
    this.#match = this.lastMatch = info.match;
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

  #endMatch(): void {
    clearTimeout(this.#timeout);
    this.#pc?.close();
    this.#pc = null;
    this.#pendingIce = [];
    this.#match = null;
  }
}
