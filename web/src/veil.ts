import { frameGrabber, loadClassifier, watch, type Classify } from './guard.ts';

const CLEAN_CHECKS_AFTER_FLAG = 3;

let classifier: Promise<Classify | null> | null = null;

/** Starts loading the model early, so it is ready by the time someone appears. */
export function prepareVideoCheck(): Promise<Classify | null> {
  classifier ??= loadClassifier().catch((err: unknown) => {
    console.warn('Video check is unavailable, videos stay blurred until tapped', err);
    return null;
  });
  return classifier;
}

export interface Veil {
  /** Call when a new person's video starts: blurs it, then clears it once a check passes. */
  watch(): void;
  /** Call when they leave: blurs the video, hides the button and stops checking. */
  reset(): void;
}

/**
 * Keeps one person's video blurred until it is known to be fine, and blurs it again if it
 * turns explicit. `button` lies over the video and lets the viewer look anyway.
 */
export function createVeil(
  video: HTMLVideoElement,
  button: HTMLButtonElement,
  setLabel: (label: 'reveal' | 'explicit') => void,
): Veil {
  const grab = frameGrabber(video);
  let stop = () => {};

  const hide = (hidden: boolean) => {
    video.classList.toggle('covered', hidden);
    video.muted = hidden; // What you cannot see, you do not hear either.
  };
  const cover = (label: 'reveal' | 'explicit') => {
    hide(true);
    setLabel(label);
    button.hidden = false;
  };
  const uncover = () => {
    hide(false);
    button.hidden = true;
  };
  button.addEventListener('click', uncover);

  async function run() {
    stop();
    cover('reveal');
    let cancelled = false;
    stop = () => (cancelled = true);
    const classify = await prepareVideoCheck();
    if (cancelled || !classify) return;

    let flagged = false;
    let clean = 0;
    stop = watch(grab, classify, (explicit) => {
      if (explicit) {
        clean = 0;
        // Someone who chose to look anyway is not asked again until the picture changes.
        if (flagged) return;
        flagged = true;
        return cover('explicit');
      }
      // One clean frame is not enough to trust someone who has just been flagged.
      if (flagged && ++clean < CLEAN_CHECKS_AFTER_FLAG) return;
      flagged = false;
      uncover();
    });
  }

  return {
    watch: () => void run(),
    reset() {
      stop();
      hide(true);
      button.hidden = true;
    },
  };
}
