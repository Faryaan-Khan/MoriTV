import switchIcon from '@material-symbols/svg-400/rounded/cameraswitch-fill.svg?raw';
import { takePreview } from './backdrop.ts';
import type { Text } from './i18n.ts';

const CHOICE_KEY = 'moritv.camera';
const CHECK_MS = 1_000;
/** A camera can take a moment to wake up, so this many black pictures in a row count. */
const BLACK_CHECKS = 3;
/** Cameras made by other apps. Most send a black picture unless that app is in use. */
const MADE_BY_APP = /virtual|\bv-?cam\b|manycam|snap camera|^obs/i;

/** The cameras people can pick from: the actual ones, or an app's if there is nothing else. */
async function cameras(): Promise<MediaDeviceInfo[]> {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === 'videoinput',
  );
  const actual = all.filter((d) => !MADE_BY_APP.test(d.label));
  return actual.length ? actual : all;
}

/** The same picture size as `constraints`, from one camera only. */
async function openOnly(deviceId: string, constraints: MediaTrackConstraints) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { ...constraints, deviceId: { exact: deviceId } },
  });
  return stream.getVideoTracks()[0]!;
}

function swap(media: MediaStream, track: MediaStreamTrack) {
  const old = media.getVideoTracks()[0]!;
  old.stop();
  track.enabled = old.enabled;
  media.removeTrack(old);
  media.addTrack(track);
}

/** The camera and microphone, or null if the person or the device says no. */
export async function openCamera(video: MediaTrackConstraints): Promise<MediaStream | null> {
  const chosen = localStorage.getItem(CHOICE_KEY);
  let media: MediaStream;
  try {
    media = await navigator.mediaDevices.getUserMedia({
      video: chosen ? { ...video, deviceId: { ideal: chosen } } : video,
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    return null;
  }
  // The browser may offer another app's camera first, so take an actual one instead.
  if (!MADE_BY_APP.test(media.getVideoTracks()[0]!.label)) return media;
  for (const { deviceId } of await cameras()) {
    try {
      swap(media, await openOnly(deviceId, video));
      break;
    } catch {
      // In use or broken, so try the next one.
    }
  }
  return media;
}

/**
 * Moves on to the next camera that opens, and remembers it. False if the camera could not be
 * changed and the old one is gone too.
 */
async function nextCamera(media: MediaStream): Promise<boolean> {
  const old = media.getVideoTracks()[0]!;
  const all = await cameras();
  const at = all.findIndex((c) => c.deviceId === old.getSettings().deviceId);
  // Phones cannot open a second camera while the first is on.
  old.stop();
  // The last one tried is the one we came from.
  for (let i = 1; i <= all.length; i++) {
    const { deviceId } = all[(at + i) % all.length]!;
    try {
      const track = await openOnly(deviceId, old.getConstraints());
      swap(media, track);
      localStorage.setItem(CHOICE_KEY, deviceId);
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
  change.hidden = true;
  screen.querySelector('.devices')!.append(change);

  const note = document.createElement('p');
  note.className = 'status black-camera';
  note.ariaLive = 'polite';
  screen.append(note);

  let black = 0;
  const say = (key: Text | null) => {
    if (key) note.dataset.t = key;
    else delete note.dataset.t;
    note.textContent = key ? t(key) : '';
  };

  const show = () => {
    black = 0;
    say(null);
    const facing = media()?.getVideoTracks()[0]?.getSettings().facingMode;
    // Only a camera that faces you should act like a mirror.
    video.classList.toggle('away', facing === 'environment');
    void cameras().then((all) => (change.hidden = all.length < 2));
  };

  change.addEventListener('click', async () => {
    const current = media();
    if (!current) return;
    change.disabled = true;
    const worked = await nextCamera(current);
    change.disabled = false;
    // They may have left meanwhile, and then nothing should keep the camera on.
    if (media() !== current) return current.getTracks().forEach((track) => track.stop());
    if (!worked) return lost();
    show();
    switched(current.getVideoTracks()[0]!);
  });

  const timer = window.setInterval(() => {
    if (!video.isConnected) return clearInterval(timer);
    const track = media()?.getVideoTracks()[0];
    const seen = !track?.enabled || change.disabled || takePreview(video);
    black = seen ? 0 : black + 1;
    if (seen && note.dataset.t) say(null);
    if (black === BLACK_CHECKS) say(change.hidden ? 'blackCamera' : 'blackCameraSwitch');
  }, CHECK_MS);

  return show;
}
