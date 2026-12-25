import { createJudge, frameGrabber, loadClassifier, watch, type Classify } from './guard.ts';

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
 * Keeps one person's video blurred until it seems fine, and blurs it again if it turns explicit or
 * can no longer be checked. `button` lies over the video and lets the viewer look anyway.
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

    const judge = createJudge((state) => {
      if (state === 'clear') uncover();
      // If the check stops working, nobody is vouching for this video any more.
      else cover(state === 'explicit' ? 'explicit' : 'reveal');
    });
    stop = watch(grab, classify, judge);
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
