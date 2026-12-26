import type { LocalVideoTrack, Room, VideoQuality } from 'livekit-client';
import type {
  LiveSummary,
  Member,
  Profile,
  ServerMessage,
  SpaceEnd,
} from '../../shared/protocol.ts';
import { Link, type Accusation } from './link.ts';

export type Joined = Extract<ServerMessage, { t: 'space' }>;

export interface SpaceEvents {
  /** Connected, or connected again. Nobody is in a space at this point. */
  ready(): void;
  online(count: number): void;
  offline(): void;
  lives(list: LiveSummary[]): void;
  joined(info: Joined): void;
  members(members: Member[], viewers: number): void;
  /** While true, our camera cannot be turned off or changed. */
  changingCamera(busy: boolean): void;
  /** Null when this person's video stops. */
  video(member: string, stream: MediaStream | null): void;
  chat(from: Member, text: string): void;
  /** `lost` means the video server dropped us. */
  ended(why: SpaceEnd | 'lost'): void;
  notice(kind: 'reported' | 'report-failed' | 'too-fast' | 'too-many-connections'): void;
  banned(until: number): void;
}

const small = matchMedia('(max-width: 860px)');

/** A visit to group rooms or broadcasts: our server decides who is in, LiveKit carries video. */
export class SpaceSession {
  #events: SpaceEvents;
  #link: Link;
  #media: MediaStream | null = null;
  #room: Room | null = null;
  #info: Joined | null = null;
  /** What to ask for from others. Null means whatever the connection can take. */
  #quality: VideoQuality | null = null;
  #allowed = new Set<string>();
  #streams = new Map<string, MediaStream>();

  constructor(profile: Profile, events: SpaceEvents) {
    this.#events = events;
    this.#link = new Link(profile, {
      welcome: (msg) => {
        events.online(msg.online);
        events.ready();
      },
      message: (msg) => this.#receive(msg),
      answered: (answer) => events.notice(answer),
      offline: () => {
        this.#hangUp();
        events.offline();
      },
    });
  }

  /**
   * Sends this camera instead of the one before. LiveKit turns on whatever it is given, so a camera
   * that is off is not handed over. Call this again when the person turns it on.
   */
  async replaceVideo(track: MediaStreamTrack): Promise<void> {
    const room = this.#room;
    if (!room || !track.enabled) return;
    const [publication] = room.localParticipant.videoTrackPublications.values();
    const sent = publication?.track as LocalVideoTrack | undefined;
    if (!sent || sent.mediaStreamTrack === track) return;
    // Turning the camera off in the meantime would be undone, so that has to wait.
    this.#events.changingCamera(true);
    try {
      await sent.replaceTrack(track, true);
    } catch {
      if (room === this.#room) this.#lost();
    } finally {
      this.#events.changingCamera(false);
    }
  }

  /** Joins a group room, or moves on to another one. */
  group(media: MediaStream): void {
    this.#hangUp();
    this.#media = media;
    this.#link.send({ t: 'group' });
  }

  goLive(title: string, media: MediaStream): void {
    this.#hangUp();
    this.#media = media;
    this.#link.send({ t: 'live-start', title });
  }

  watch(space: string): void {
    this.#hangUp();
    this.#media = null;
    this.#link.send({ t: 'live-watch', space });
  }

  list(): void {
    this.#link.send({ t: 'live-list' });
  }

  chat(text: string): boolean {
    if (!this.#info) return false;
    this.#link.send({ t: 'space-chat', space: this.#info.space, text });
    return true;
  }

  accuse(message: Accusation): void {
    this.#link.accuse(message);
  }

  leave(): void {
    this.#hangUp();
    this.#link.send({ t: 'stop' });
  }

  /** Returns false if a report could not be sent. */
  close(): boolean {
    this.#hangUp();
    return this.#link.close();
  }

  #receive(msg: ServerMessage): void {
    switch (msg.t) {
      case 'online':
        return this.#events.online(msg.count);
      case 'live-list':
        return this.#events.lives(msg.lives);
      case 'space':
        this.#hangUp();
        this.#info = msg;
        this.#allowed = new Set(msg.members.map((m) => m.id));
        this.#events.joined(msg);
        this.#connect(msg).catch((err: unknown) => {
          console.warn('Could not join the video room', err);
          if (this.#info === msg) this.#lost();
        });
        return;
      case 'space-members':
        if (msg.space !== this.#info?.space) return;
        this.#allowed = new Set(msg.members.map((m) => m.id));
        this.#events.members(msg.members, msg.viewers);
        this.#allow();
        return this.#sync();
      case 'space-chat':
        if (msg.space === this.#info?.space) this.#events.chat(msg.from, msg.text);
        return;
      case 'space-ended':
        // An answer about a space we have since left says nothing about the one we are in.
        if (this.#info && msg.space !== this.#info.space) return;
        this.#hangUp();
        return this.#events.ended(msg.why);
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

  async #connect(info: Joined): Promise<void> {
    // Loaded on demand: one-to-one chat does not need it.
    const {
      LocalAudioTrack,
      LocalVideoTrack,
      Room,
      RoomEvent,
      VideoPreset,
      VideoPresets,
      VideoQuality,
      setLogLevel,
    } = await import('livekit-client');
    if (this.#info !== info) return;
    setLogLevel('warn');
    const room = new Room({ dynacast: true });
    this.#room = room;
    const live = info.kind === 'live';
    // Phones get a smaller picture, which saves people's mobile data.
    this.#quality = small.matches ? (live ? VideoQuality.MEDIUM : VideoQuality.LOW) : null;
    for (const event of [
      RoomEvent.TrackPublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
    ]) {
      room.on(event, () => this.#sync());
    }
    room.on(RoomEvent.Disconnected, () => room === this.#room && this.#lost());

    await room.connect(info.url, info.token, { autoSubscribe: false });
    if (room !== this.#room) return void room.disconnect();
    this.#allow();
    this.#sync();
    if (info.role === 'viewer') return;

    for (const kind of ['audio', 'video'] as const) {
      const track = this.#media?.getTracks().find((t) => t.kind === kind);
      if (!track) continue;
      const wasOff = !track.enabled;
      const Track = kind === 'audio' ? LocalAudioTrack : LocalVideoTrack;
      const sent = new Track(track, track.getConstraints(), true);
      // LiveKit turns every new track on, right after this. Nothing is sent yet, so undo it first.
      await new Promise((done) => setTimeout(done));
      if (wasOff) track.enabled = false;
      if (room !== this.#room) return;
      await room.localParticipant.publishTrack(sent, {
        // The person can turn the track back on after leaving, so LiveKit must not stop it.
        stopMicTrackOnMute: false,
        videoCodec: 'vp8',
        videoEncoding: live
          ? { maxBitrate: 1_200_000, maxFramerate: 30 }
          : { maxBitrate: 450_000, maxFramerate: 24 },
        videoSimulcastLayers: live
          ? [VideoPresets.h180, VideoPresets.h360]
          : [new VideoPreset(320, 180, 120_000, 15)],
      });
      if (room !== this.#room) return;
    }
    // The camera may have been changed while we were publishing.
    const camera = this.#media?.getVideoTracks()[0];
    if (camera) await this.replaceVideo(camera);
  }

  /** Has LiveKit send our video only to people our server says are in the room with us. */
  #allow(): void {
    if (this.#info?.kind !== 'group' || this.#room?.state !== 'connected') return;
    this.#room.localParticipant.setTrackSubscriptionPermissions(
      false,
      [...this.#allowed].map((id) => ({ participantIdentity: id, allowAll: true })),
    );
  }

  /** Plays the people on our list, and nobody else the video server may have let in. */
  #sync(): void {
    const room = this.#room;
    if (!room) return;
    const seen = new Set<string>();
    for (const person of room.remoteParticipants.values()) {
      const allowed = this.#allowed.has(person.identity);
      const tracks: MediaStreamTrack[] = [];
      for (const pub of person.trackPublications.values()) {
        if (pub.isDesired !== allowed) pub.setSubscribed(allowed);
        if (!allowed || !pub.track) continue;
        tracks.push(pub.track.mediaStreamTrack);
        if (pub.kind === 'video' && this.#quality !== null) pub.setVideoQuality(this.#quality);
      }
      if (!tracks.length) continue;
      seen.add(person.identity);
      this.#play(person.identity, tracks);
    }
    for (const id of [...this.#streams.keys()]) {
      if (seen.has(id)) continue;
      this.#streams.delete(id);
      this.#events.video(id, null);
    }
  }

  #play(id: string, tracks: MediaStreamTrack[]): void {
    const known = this.#streams.get(id);
    const stream = known ?? new MediaStream();
    for (const old of stream.getTracks()) if (!tracks.includes(old)) stream.removeTrack(old);
    for (const track of tracks) stream.addTrack(track);
    if (known) return;
    this.#streams.set(id, stream);
    this.#events.video(id, stream);
  }

  #lost(): void {
    this.leave();
    this.#events.ended('lost');
  }

  #hangUp(): void {
    const room = this.#room;
    this.#room = this.#info = null;
    this.#allowed.clear();
    this.#streams.clear();
    // Our camera belongs to the page, which may be about to use it in the next room.
    void room?.disconnect(false);
  }
}
