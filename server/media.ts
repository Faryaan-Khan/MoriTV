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
  #rooms: RoomServiceClient;
  #key: string;
  #secret: string;

  constructor({ apiUrl, key, secret }: NonNullable<Config['livekit']>) {
    this.#rooms = new RoomServiceClient(apiUrl, key, secret);
    this.#key = key;
    this.#secret = secret;
  }

  async open(room: string): Promise<void> {
    await this.#rooms.createRoom({ name: room, emptyTimeout: EMPTY_ROOM_SECONDS });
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
