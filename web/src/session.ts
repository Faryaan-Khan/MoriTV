import type { IceServer, Origin, Profile, ServerMessage, Signal } from '../../shared/protocol.ts';
import { Link, REPORTABLE_FOR_MS, type Accusation, type Welcome } from './link.ts';

const CONNECT_TIMEOUT_MS = 20_000;
const MAX_VIDEO_BITRATE = 1_500_000;

export type Matched = Extract<ServerMessage, { t: 'matched' }>;

export interface PastMatch {
  match: string;
  endedAt: number;
}

export const untilTooLate = (past: PastMatch) =>
  Math.max(0, past.endedAt + REPORTABLE_FOR_MS - Date.now());

export const canReport = (past: PastMatch | null): past is PastMatch =>
  past !== null && untilTooLate(past) > 0;

export interface SessionEvents {
  online(count: number): void;
  /** What the other person will be told about where we are. */
  origin(from: Origin | null): void;
  searching(): void;
  matched(info: Matched): void;
  stream(stream: MediaStream): void;
  connected(): void;
  /** A blurred still of the other person, to show until their video is here. */
  preview(pixels: string): void;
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
  #media: MediaStream;
  #link: Link;
  #pc: RTCPeerConnection | null = null;
  #rtcConfig: RTCConfiguration = {};
  #pendingIce: RTCIceCandidateInit[] = [];
  #signals: Promise<void> = Promise.resolve();
  #timeout = 0;
  #match: string | null = null;
  /** Whether the two people in this match have seen or read anything of each other. */
  #met = false;
  #previous: PastMatch | null;
  #paused = false;

  constructor(
    profile: Profile,
    media: MediaStream,
    events: SessionEvents,
    previous: PastMatch | null,
  ) {
    this.#previous = previous;
    this.#media = media;
    this.#events = events;
    this.#link = new Link(profile, {
      welcome: (msg) => this.#welcome(msg),
      message: (msg) => this.#receive(msg),
      answered: (answer) => events.notice(answer),
      offline: () => {
        this.#endMatch();
        events.offline();
      },
    });
  }

  get current(): string | null {
    return this.#match;
  }

  /** The match before, for as long as it can be reported: people often leave right after. */
  get previous(): PastMatch | null {
    return canReport(this.#previous) ? this.#previous : null;
  }

  /** The camera in the stream has changed, so send the new one to whoever is here. */
  replaceVideo(track: MediaStreamTrack): void {
    const pc = this.#pc;
    const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
    void sender?.replaceTrack(track).catch(() => pc === this.#pc && this.#fail());
  }

  next(): void {
    this.#paused = false;
    this.#endMatch();
    this.#link.send({ t: 'next' });
  }

  /** Ends the call and leaves the queue, but stays connected, ready for `next`. */
  pause(): void {
    this.#paused = true;
    this.#endMatch();
    this.#link.send({ t: 'stop' });
  }

  preview(pixels: string): void {
    if (this.#match) this.#link.send({ t: 'preview', match: this.#match, pixels });
  }

  chat(text: string): boolean {
    if (!this.#match) return false;
    this.#link.send({ t: 'chat', match: this.#match, text });
    return true;
  }

  accuse(message: Accusation): void {
    this.#link.accuse(message);
    if ('match' in message) this.#forget(message.match);
  }

  /** Returns false if a report could not be sent. */
  close(): boolean {
    this.#endMatch();
    return this.#link.close();
  }

  #welcome(msg: Welcome): void {
    this.#rtcConfig = {
      iceServers: msg.iceServers as IceServer[],
      iceTransportPolicy: msg.relayOnly ? 'relay' : 'all',
    };
    this.#events.online(msg.online);
    this.#events.origin(msg.from ?? null);
    if (!this.#paused) this.next();
  }

  #receive(msg: ServerMessage): void {
    switch (msg.t) {
      case 'online':
        return this.#events.online(msg.count);
      case 'waiting':
        if (this.#paused) return;
        return this.#events.searching();
      case 'matched':
        // It can cross our "stop" on the way. The server ends that match by itself.
        if (this.#paused) return;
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
      case 'preview':
        if (msg.match === this.#match) this.#events.preview(msg.pixels);
        return;
      case 'ended':
        if (msg.match !== this.#match) return;
        this.#endMatch();
        return this.#events.ended('left');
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
    if (match === this.#match) this.#link.send({ t: 'signal', match, signal });
  }

  #fail(): void {
    if (!this.#match) return;
    this.#endMatch();
    // Tell the server too, so the other side is not left waiting for us.
    this.#link.send({ t: 'stop' });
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
