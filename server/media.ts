import { randomUUID } from 'node:crypto';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import type { Config } from './config.ts';

/** The video server, reduced to what rooms and broadcasts need, so tests can fake it. */
export interface Media {
  open(room: string): Promise<void>;
  close(room: string): Promise<void>;
  /** A pass for one person, in one room, in one role. */
  token(room: string, member: string, role: MediaRole): Promise<string>;
  /** Everyone connected to the room right now. */
  members(room: string): Promise<string[]>;
  remove(room: string, member: string): Promise<void>;
}

/** Talkers send and receive. Viewers only receive, and nobody else in the room sees them. */
export type MediaRole = 'talker' | 'viewer';

/** Only has to last until the browser connects. */
const TOKEN_TTL_SECONDS = 60;
/** LiveKit deletes a room nobody has joined after this long. */
const EMPTY_ROOM_SECONDS = 120;

export class LiveKitMedia implements Media {
  #apiUrl: string;
  #checked = false;
  #rooms: RoomServiceClient;
  #key: string;
  #secret: string;

  constructor({ apiUrl, key, secret }: NonNullable<Config['livekit']>) {
    this.#apiUrl = apiUrl;
    this.#rooms = new RoomServiceClient(apiUrl, key, secret);
    this.#key = key;
    this.#secret = secret;
  }

  async open(room: string): Promise<void> {
    if (!this.#checked) await this.#checkAutoCreate();
    this.#checked = true;
    await this.#rooms.createRoom({ name: room, emptyTimeout: EMPTY_ROOM_SECONDS });
  }

  /**
   * With LiveKit's default settings, joining creates the room, so an old token would bring
   * back a broadcast we had ended. LiveKit says whether a token would work without using it.
   */
  async #checkAutoCreate(): Promise<void> {
    const token = await this.token(`check-${randomUUID()}`, 'check', 'viewer');
    const answer = await fetch(`${this.#apiUrl}/rtc/validate?access_token=${token}`);
    if (answer.status === 404) return;
    throw new Error(
      answer.ok
        ? 'Set room.auto_create to false in the LiveKit config. Rooms stay off until then.'
        : `LiveKit refused our token with status ${answer.status}. Check LIVEKIT_API_KEY and LIVEKIT_API_SECRET.`,
    );
  }

  async close(room: string): Promise<void> {
    await this.#rooms.deleteRoom(room);
  }

  token(room: string, member: string, role: MediaRole): Promise<string> {
    const token = new AccessToken(this.#key, this.#secret, {
      identity: member,
      ttl: TOKEN_TTL_SECONDS,
    });
    token.addGrant({
      room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: role === 'talker',
      canPublishData: false,
      canUpdateOwnMetadata: false,
      hidden: role === 'viewer',
    });
    return token.toJwt();
  }

  async members(room: string): Promise<string[]> {
    return (await this.#rooms.listParticipants(room)).map((p) => p.identity);
  }

  async remove(room: string, member: string): Promise<void> {
    await this.#rooms.removeParticipant(room, member);
  }
}
