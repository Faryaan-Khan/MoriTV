import { pulse } from './motion.ts';
import mic from '@material-symbols/svg-400/rounded/mic-fill.svg?raw';
import micOff from '@material-symbols/svg-400/rounded/mic_off-fill.svg?raw';
import cam from '@material-symbols/svg-400/rounded/videocam-fill.svg?raw';
import camOff from '@material-symbols/svg-400/rounded/videocam_off-fill.svg?raw';

const DEVICES = {
  mic: { kind: 'audio', on: mic, off: micOff },
  cam: { kind: 'video', on: cam, off: camOff },
} as const;

/**
 * Makes `button` turn the microphone or camera on and off. The page gives it its name, from
 * data-t-label. `changed` hears about each press. Returns a function to call when the devices may have changed.
 */
export function deviceButton(
  button: HTMLButtonElement,
  device: keyof typeof DEVICES,
  media: () => MediaStream | null,
  changed?: (track: MediaStreamTrack) => void,
): () => void {
  const { kind, on, off } = DEVICES[device];
  const track = () =>
    media()
      ?.getTracks()
      .find((t) => t.kind === kind);
  const show = () => {
    const enabled = track()?.enabled ?? true;
    button.setAttribute('aria-pressed', String(enabled));
  };
  button.addEventListener('click', () => {
    const current = track();
    if (current) current.enabled = !current.enabled;
    show();
    pulse(button);
    if (current) changed?.(current);
  });
  // Both icons are always there, so that one can fade into the other.
  button.innerHTML = on + off;
  for (const icon of button.children) icon.setAttribute('aria-hidden', 'true');
  show();
  return show;
}
