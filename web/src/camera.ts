import switchIcon from '@material-symbols/svg-400/rounded/cameraswitch-fill.svg?raw';
import { takePreview } from './backdrop.ts';
import type { Text } from './i18n.ts';

const CHECK_MS = 1_000;
/** A camera can take a moment to wake up, so this many black pictures in a row count. */
const BLACK_CHECKS = 3;
/** Cameras made by other apps, which often send black, and those that only read faces to log in. */
const NOT_FOR_VIDEO = /virtual|\bv-?cam\b|manycam|snap camera|^obs|\bir\b|infrared/i;
const phone = matchMedia('(pointer: coarse)');

/** What people picked in the setup, by device id. */
const KEYS = { cam: 'moritv.camera', mic: 'moritv.mic', sound: 'moritv.sound' } as const;
export type Device = keyof typeof KEYS;
export const chosen = (device: Device) => localStorage.getItem(KEYS[device]) ?? undefined;
export const choose = (device: Device, id: string) => localStorage.setItem(KEYS[device], id);

/** The cameras people can pick from: the actual ones, or an app's if there is nothing else. */
export async function cameras(): Promise<MediaDeviceInfo[]> {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === 'videoinput',
  );
  const actual = all.filter((d) => !NOT_FOR_VIDEO.test(d.label));
  return actual.length ? actual : all;
}

/** Plays through the speaker or headphones the person picked, where the browser allows it. */
export function useChosenSound(element: HTMLMediaElement): void {
  // It may be unplugged by now, and then the usual one is fine. Some browsers have no choice.
  if ('setSinkId' in element) void element.setSinkId(chosen('sound') ?? '').catch(() => undefined);
}

/** What to ask the browser for: the devices picked before, or else the camera that faces you. */
export const wanted = (video: MediaTrackConstraints): MediaStreamConstraints => ({
  video: { facingMode: { ideal: 'user' }, ...video, ...ideally(chosen('cam')) },
  audio: { echoCancellation: true, noiseSuppression: true, ...ideally(chosen('mic')) },
});
const ideally = (deviceId?: string) => (deviceId ? { deviceId: { ideal: deviceId } } : {});

/** Another camera, with the same picture size as `like`. */
async function openCameraBy(which: MediaTrackConstraints, like: MediaTrackConstraints) {
  const video = { ...like, ...which };
  if (!which.deviceId) delete video.deviceId;
  if (!which.facingMode) delete video.facingMode;
  const stream = await navigator.mediaDevices.getUserMedia({ video });
  return stream.getVideoTracks()[0]!;
}

export function swap(media: MediaStream, track: MediaStreamTrack) {
  const old = media.getTracks().find((t) => t.kind === track.kind)!;
  old.stop();
  track.enabled = old.enabled;
  media.removeTrack(old);
  media.addTrack(track);
}

/** The browser may offer another app's camera first, so take an actual one instead. */
export async function useActualCamera(media: MediaStream): Promise<MediaStream> {
  const [offered] = media.getVideoTracks();
  if (!NOT_FOR_VIDEO.test(offered!.label)) return media;
  for (const { deviceId } of await cameras()) {
    try {
      swap(media, await openCameraBy({ deviceId: { exact: deviceId } }, offered!.getConstraints()));
      break;
    } catch {
      // In use or broken, so try the next one.
    }
  }
  return media;
}

/** Already open from the setup, so that nobody is asked twice. */
let ready: MediaStream | null = null;
export function keepForCall(media: MediaStream): void {
  ready = media;
}

/** The camera and microphone, or null if the person or the device says no. */
export async function openCamera(video: MediaTrackConstraints): Promise<MediaStream | null> {
  const media = ready;
  ready = null;
  if (media?.getTracks().every((track) => track.readyState === 'live')) {
    // Only the size can differ, and any size will do.
    await media
      .getVideoTracks()[0]!
      .applyConstraints(video)
      .catch(() => undefined);
    return media;
  }
  media?.getTracks().forEach((track) => track.stop());
  try {
    return await useActualCamera(await navigator.mediaDevices.getUserMedia(wanted(video)));
  } catch {
    return null;
  }
}

/**
 * Turns a phone's camera around, or moves on to the next camera of a computer. False if the
 * camera could not be changed and the old one is gone too.
 */
async function nextCamera(media: MediaStream): Promise<boolean> {
  const old = media.getVideoTracks()[0]!;
  const { deviceId, facingMode } = old.getSettings();
  const all = await cameras();
  const at = all.findIndex((c) => c.deviceId === deviceId);
  // The last one to try is the one we came from.
  const next: MediaTrackConstraints[] = all.map((_, i) => ({
    deviceId: { exact: all[(at + 1 + i) % all.length]!.deviceId },
  }));
  // Phones list every lens on the back as a camera of its own.
  if (phone.matches && facingMode) {
    next.unshift({ facingMode: { exact: facingMode === 'user' ? 'environment' : 'user' } });
  }
  // Phones cannot open a second camera while the first is on.
  old.stop();
  for (const which of next) {
    try {
      swap(media, await openCameraBy(which, old.getConstraints()));
      return true;
    } catch {
      // In use or broken, so try the next one.
    }
  }
  return false;
}

interface OwnCamera {
  /** Your own video, inside its `.screen`, which also holds the `.devices` buttons. */
  video: HTMLVideoElement;
  media: () => MediaStream | null;
  t: (key: Text) => string;
  /** The stream has a new camera in it, for whoever sends it. */
  switched: (track: MediaStreamTrack) => void;
  lost: () => void;
}

/**
 * Adds a button to change camera, and says so when the picture is black. Returns a function to
 * call when the camera has just been opened.
 */
export function ownCamera({ video, media, t, switched, lost }: OwnCamera): () => void {
  const screen = video.parentElement!;
  const change = document.createElement('button');
  change.type = 'button';
  change.className = 'switch-camera';
  change.dataset.tLabel = 'switchCamera';
  change.title = t('switchCamera');
  change.setAttribute('aria-label', change.title);
  change.innerHTML = switchIcon;
  change.firstElementChild!.setAttribute('aria-hidden', 'true');
  change.disabled = true;
  screen.querySelector('.devices')!.append(change);

  const note = document.createElement('p');
  note.className = 'status black-camera';
  note.ariaLive = 'polite';
  screen.append(note);

  let black = 0;
  let switching = false;
  const say = (key: Text | null) => {
    if (key) note.dataset.t = key;
    else delete note.dataset.t;
    note.textContent = key ? t(key) : '';
  };

  /** Greyed out when there is nothing to switch to. */
  const count = async () => {
    if (!video.isConnected) {
      return navigator.mediaDevices.removeEventListener('devicechange', count);
    }
    change.disabled = switching || (await cameras()).length < 2;
  };

  const show = () => {
    black = 0;
    say(null);
    const facing = media()?.getVideoTracks()[0]?.getSettings().facingMode;
    // Only a camera that faces you should act like a mirror.
    video.classList.toggle('away', facing === 'environment');
    navigator.mediaDevices.addEventListener('devicechange', count);
    void count();
  };

  change.addEventListener('click', async () => {
    const current = media();
    if (!current) return;
    // Turning it off halfway would leave the last picture frozen for everyone else.
    const onOff = screen.querySelector<HTMLButtonElement>('[data-t-label="cam"]');
    switching = change.disabled = true;
    if (onOff) onOff.disabled = true;
    const worked = await nextCamera(current);
    switching = change.disabled = false;
    if (onOff) onOff.disabled = false;
    // They may have left meanwhile, and then nothing should keep the camera on.
    if (media() !== current) return current.getTracks().forEach((track) => track.stop());
    if (!worked) return lost();
    show();
    switched(current.getVideoTracks()[0]!);
  });

  const timer = window.setInterval(() => {
    if (!video.isConnected) return clearInterval(timer);
    const track = media()?.getVideoTracks()[0];
    const seen = !track?.enabled || switching || takePreview(video);
    black = seen ? 0 : black + 1;
    if (seen && note.dataset.t) say(null);
    if (black === BLACK_CHECKS) say(change.disabled ? 'blackCamera' : 'blackCameraSwitch');
  }, CHECK_MS);

  return show;
}
