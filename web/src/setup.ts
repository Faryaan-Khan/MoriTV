import {
  cameras,
  choose,
  chosen,
  keepForCall,
  swap,
  useActualCamera,
  useChosenSound,
  wanted,
  type Device,
} from './camera.ts';
import type { Text } from './i18n.ts';
import { openFrom } from './motion.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const SIZE = { width: { ideal: 640 }, height: { ideal: 480 } };
const KINDS = { cam: 'videoinput', mic: 'audioinput', sound: 'audiooutput' } as const;

/** Chrome's own button for the camera and microphone. TypeScript does not know it yet. */
interface UserMediaElement extends HTMLElement {
  readonly stream: MediaStream | null;
  readonly error: DOMException | null;
  setConstraints(constraints: MediaStreamConstraints): void;
}

/** Whether the camera and microphone open without a question. */
async function allowed(): Promise<boolean> {
  try {
    const states = await Promise.all(
      ['camera', 'microphone'].map((name) =>
        navigator.permissions.query({ name: name as PermissionName }),
      ),
    );
    return states.every(({ state }) => state === 'granted');
  } catch {
    // This browser does not tell. It only gives the names of devices once it is allowed.
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.some((d) => d.kind === 'videoinput' && d.label);
  }
}

/** How to be asked only once differs from browser to browser. */
function keepText(): Text {
  const agent = navigator.userAgent;
  if (agent.includes('Firefox')) return 'keepFirefox';
  return /Safari/.test(agent) && !/Chrom|Android/.test(agent) ? 'keepSafari' : 'keepAllowed';
}

/** The dialog where people allow the camera and microphone and pick which ones to use. */
export function createSetup(t: (key: Text) => string) {
  const dialog = $<HTMLDialogElement>('setup');
  const video = $<HTMLVideoElement>('setup-video');
  const error = $('setup-error');
  const selects = {
    cam: $<HTMLSelectElement>('setup-cam'),
    mic: $<HTMLSelectElement>('setup-mic'),
    sound: $<HTMLSelectElement>('setup-sound'),
  };
  const done = $<HTMLButtonElement>('setup-done');
  let media: MediaStream | null = null;
  /** Counts how often the dialog was opened, to tell answers that come too late. */
  let visits = 0;
  /** The visit in which the browser is being asked. */
  let asking = 0;
  let audio: AudioContext | null = null;

  const say = (key: Text | null) => {
    if (key) error.dataset.t = key;
    else delete error.dataset.t;
    error.textContent = key ? t(key) : '';
  };
  const failed = (why: unknown) =>
    say(
      (why as DOMException | null)?.name === 'NotAllowedError' ? 'devicesBlocked' : 'deviceFailed',
    );

  /** Shows how loud the microphone is, so people can see that it is the right one. */
  function listen() {
    void audio?.close();
    const context = (audio = new AudioContext());
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(new MediaStream(media!.getAudioTracks())).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const draw = () => {
      if (context !== audio) return;
      analyser.getFloatTimeDomainData(samples);
      const loudest = samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
      $('level').style.scale = `${Math.min(1, loudest * 2)} 1`;
      requestAnimationFrame(draw);
    };
    draw();
  }

  async function list() {
    const facing = media?.getVideoTracks()[0]?.getSettings().facingMode;
    video.classList.toggle('away', facing === 'environment');
    const all = await navigator.mediaDevices.enumerateDevices();
    const using = {
      cam: media?.getVideoTracks()[0]?.getSettings().deviceId,
      mic: media?.getAudioTracks()[0]?.getSettings().deviceId,
      sound: chosen('sound'),
    };
    for (const device of ['cam', 'mic', 'sound'] as const) {
      const found =
        device === 'cam' ? await cameras() : all.filter((d) => d.kind === KINDS[device]);
      const options = found
        // Windows lists the usual device a second time, for phone calls.
        .filter((d) => d.deviceId && d.deviceId !== 'communications')
        .map((d) => new Option(d.label, d.deviceId, false, d.deviceId === using[device]));
      selects[device].replaceChildren(...options);
      selects[device].disabled = options.length < 2;
    }
    // Some browsers leave the sound to the phone or computer.
    $('sound-field').hidden = !('setSinkId' in video) || !selects.sound.options.length;
  }

  async function opened(stream: MediaStream, visit: number) {
    const actual = await useActualCamera(stream);
    // Closed while the browser was asking, or the other button was first. Nothing may stay on.
    if (visit !== visits || !dialog.open || media) return stop(actual);
    media = actual;
    say(null);
    $('ask').hidden = true;
    $('choose').hidden = false;
    done.hidden = done.disabled = false;
    video.srcObject = media;
    listen();
    await list();
  }

  async function ask() {
    // One question at a time, however often the button is pressed.
    const visit = visits;
    if (asking === visit) return;
    asking = visit;
    say(null);
    try {
      await opened(await navigator.mediaDevices.getUserMedia(wanted(SIZE)), visit);
    } catch (why) {
      if (visit === visits) failed(why);
    }
    if (asking === visit) asking = 0;
  }

  function askButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'primary';
    button.dataset.t = 'allowDevices';
    button.textContent = t('allowDevices');
    button.addEventListener('click', () => void ask());
    return button;
  }

  /** Chrome's own button also works for people who blocked the camera before. */
  function browserButton() {
    const button = document.createElement('usermedia') as UserMediaElement;
    const visit = visits;
    button.setConstraints(wanted(SIZE));
    button.addEventListener('stream', () => button.stream && void opened(button.stream, visit));
    button.addEventListener('cancel', () => say('devicesBlocked'));
    button.addEventListener('error', () => {
      // It refuses a press that comes too soon after it appears. Ours does not.
      if (button.error?.name === 'InvalidStateError') button.replaceWith(askButton());
      else failed(button.error);
    });
    return button;
  }

  const stop = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

  async function open(source: Element): Promise<void> {
    visits++;
    say(null);
    $('ask').hidden = false;
    $('choose').hidden = done.hidden = true;
    $('ask-button').replaceChildren(
      'HTMLUserMediaElement' in window ? browserButton() : askButton(),
    );
    const keep = $('ask-keep');
    keep.dataset.t = keepText();
    keep.textContent = t(keep.dataset.t as Text);
    dialog.returnValue = '';
    openFrom(dialog, source);
    if (await allowed()) await ask();
  }

  for (const device of ['cam', 'mic'] as const) {
    selects[device].addEventListener('change', () => void change(device));
  }
  async function change(device: 'cam' | 'mic') {
    const current = media;
    if (!current) return;
    const key = device === 'cam' ? 'video' : 'audio';
    const old = current.getTracks().find((track) => track.kind === key)!;
    const picked = selects[device].value;
    selects.cam.disabled = selects.mic.disabled = done.disabled = true;
    say(null);
    // Phones cannot open a second camera while the first is on.
    old.stop();
    // If the picked one does not open, go back to the one before.
    for (const deviceId of [picked, old.getSettings().deviceId]) {
      if (!deviceId) continue;
      const asked: MediaTrackConstraints = {
        ...(wanted(SIZE)[key] as MediaTrackConstraints),
        deviceId: { exact: deviceId },
      };
      if (device === 'cam') delete asked.facingMode;
      try {
        const [track] = (await navigator.mediaDevices.getUserMedia({ [key]: asked })).getTracks();
        swap(current, track!);
        if (media !== current) return stop(current);
        if (deviceId === picked) remember(device, track!);
        if (device === 'mic') listen();
        break;
      } catch (why) {
        if (media !== current) return;
        failed(why);
      }
    }
    // Without a camera or without a microphone, the only way on is to pick another one.
    done.disabled = current.getTracks().some((track) => track.readyState === 'ended');
    await list();
  }
  /** Calls always start with the camera that faces you, so the one on the back is not kept. */
  function remember(device: Device, track: MediaStreamTrack) {
    const { deviceId, facingMode } = track.getSettings();
    if (deviceId && facingMode !== 'environment') choose(device, deviceId);
  }
  selects.sound.addEventListener('change', () => choose('sound', selects.sound.value));

  $('test-sound').addEventListener('click', async () => {
    const context = new AudioContext();
    const out = context.createMediaStreamDestination();
    const volume = new GainNode(context, { gain: 0.2 });
    volume.connect(out);
    for (const [i, frequency] of [523, 659, 784].entries()) {
      const tone = new OscillatorNode(context, { frequency });
      tone.connect(volume);
      tone.start(context.currentTime + 0.1 + i * 0.2);
      tone.stop(context.currentTime + 0.28 + i * 0.2);
    }
    const player = new Audio();
    player.srcObject = out.stream;
    useChosenSound(player);
    await player.play();
    setTimeout(() => void context.close(), 1_500);
  });

  let finish: ((go: boolean) => void) | null = null;
  dialog.addEventListener('close', () => {
    void audio?.close();
    audio = null;
    video.srcObject = null;
    const go = dialog.returnValue === 'ok' && media !== null;
    if (go && finish) keepForCall(media!);
    else if (media) stop(media);
    media = null;
    finish?.(go);
    finish = null;
  });

  return {
    /** Lets people change their devices at any time. */
    open: (source: Element) => void open(source),
    /** Before a call: true at once if the browser already allows it, or else after the dialog. */
    async ready(source: Element): Promise<boolean> {
      if (await allowed()) return true;
      return new Promise((resolve) => {
        finish = resolve;
        void open(source);
      });
    },
  };
}
