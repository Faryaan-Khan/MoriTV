/**
 * Looks at the stranger's video on this device and says whether it seems explicit.
 * No frame ever leaves the browser. The model makes mistakes both ways, so it only
 * decides what starts blurred; people can always tap to show, skip, or report.
 */

export interface Prediction {
  className: string;
  probability: number;
}
export type Classify = (frame: ImageData) => Promise<Prediction[]>;

const EXPLICIT_CLASSES = ['Porn', 'Hentai'];
const EXPLICIT_THRESHOLD = 0.5;
/** A check that takes longer than this counts as failed. */
const CHECK_TIMEOUT_MS = 3_000;
/** Clean checks in a row before a video is shown, depending on what was known before. */
const CLEAN_CHECKS_NEEDED = { waiting: 2, unknown: 2, explicit: 3 };
const MODEL_INPUT_PX = 224;

export type Verdict = 'clean' | 'explicit' | 'unknown';

/** Look often at first, when someone is most likely to show something harmless and switch. */
const pauseAfter = (checks: number) => (checks < 2 ? 400 : checks < 18 ? 600 : 1_500);

export function isExplicit(predictions: Prediction[]): boolean {
  const score = predictions
    .filter((p) => EXPLICIT_CLASSES.includes(p.className))
    .reduce((sum, p) => sum + p.probability, 0);
  return score >= EXPLICIT_THRESHOLD;
}

type Reply = { id: number; predictions?: Prediction[]; error?: string };

/** The model is a few megabytes, so it is only fetched once someone starts a chat. */
export function loadClassifier(): Promise<Classify> {
  const worker = new Worker(new URL('./guard.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve(p: Prediction[]): void; reject(err: Error): void }>();
  let lastId = 0;

  const ask = (frame?: ImageData) =>
    new Promise<Prediction[]>((resolve, reject) => {
      waiting.set(++lastId, { resolve, reject });
      worker.postMessage({ id: lastId, frame }, frame ? [frame.data.buffer] : []);
    });
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const answer = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) answer?.reject(new Error(data.error));
    else answer?.resolve(data.predictions ?? []);
  };
  worker.onerror = () => {
    for (const answer of waiting.values()) answer.reject(new Error('The video check crashed'));
    waiting.clear();
  };
  // An empty question is answered as soon as the model is ready.
  return ask().then(() => ask);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The video check took too long')), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Checks a video now and then until stopped. Returns the function that stops it. */
export function watch(
  grab: () => ImageData | null,
  classify: Classify,
  onVerdict: (verdict: Verdict) => void,
): () => void {
  let stopped = false;
  let checks = 0;
  let busy = false;
  let timer: ReturnType<typeof setTimeout>;
  const check = async () => {
    // On a slow phone an answer can come long after we gave up on it. Asking again before
    // then would only make the queue longer, and the check would never catch up.
    const frame = busy ? null : grab();
    if (frame) {
      let verdict: Verdict = 'unknown';
      busy = true;
      const answer = classify(frame).finally(() => (busy = false));
      try {
        verdict = isExplicit(await withTimeout(answer, CHECK_TIMEOUT_MS)) ? 'explicit' : 'clean';
      } catch (err) {
        console.warn('Video check failed', err);
      }
      if (stopped) return;
      onVerdict(verdict);
    }
    timer = setTimeout(() => void check(), frame ? pauseAfter(++checks) : 200);
  };
  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/**
 * Turns single verdicts into what to show, calling `onChange` only when that changes. So
 * someone who chooses to look anyway is not asked again until something new happens.
 */
export function createJudge(onChange: (state: 'clear' | 'explicit' | 'unknown') => void) {
  let state: 'waiting' | 'clear' | 'explicit' | 'unknown' = 'waiting';
  let clean = 0;
  return (verdict: Verdict) => {
    if (verdict === 'clean') {
      if (state === 'clear' || ++clean < CLEAN_CHECKS_NEEDED[state]) return;
      state = 'clear';
    } else {
      clean = 0;
      if (verdict === state) return;
      state = verdict;
    }
    clean = 0;
    onChange(state);
  };
}

/** Returns a function that copies the current frame of `video` at the size the model wants. */
export function frameGrabber(video: HTMLVideoElement): () => ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MODEL_INPUT_PX;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return () => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return null;
    ctx.drawImage(video, 0, 0, MODEL_INPUT_PX, MODEL_INPUT_PX);
    return ctx.getImageData(0, 0, MODEL_INPUT_PX, MODEL_INPUT_PX);
  };
}
