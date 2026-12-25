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
const CHECK_EVERY_MS = 1_500;
const MODEL_INPUT_PX = 224;

export function isExplicit(predictions: Prediction[]): boolean {
  const score = predictions
    .filter((p) => EXPLICIT_CLASSES.includes(p.className))
    .reduce((sum, p) => sum + p.probability, 0);
  return score >= EXPLICIT_THRESHOLD;
}

type Reply = { ready?: boolean; predictions?: Prediction[]; error?: string };

/** The model is a few megabytes, so it is only fetched once someone starts a chat. */
export async function loadClassifier(): Promise<Classify> {
  const worker = new Worker(new URL('./guard.worker.ts', import.meta.url), { type: 'module' });
  const reply = () =>
    new Promise<Reply>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<Reply>) =>
        e.data.error ? reject(new Error(e.data.error)) : resolve(e.data);
      worker.onerror = () => reject(new Error('The video check could not start'));
    });
  await reply();

  // One frame at a time, so each answer belongs to the frame just sent.
  let last: Promise<unknown> = Promise.resolve();
  return (frame) => {
    const result = last
      .catch(() => undefined)
      .then(async () => {
        const answer = reply();
        worker.postMessage(frame, [frame.data.buffer]);
        return (await answer).predictions ?? [];
      });
    last = result;
    return result;
  };
}

/** Checks a video now and then until stopped. Returns the function that stops it. */
export function watch(
  grab: () => ImageData | null,
  classify: Classify,
  onVerdict: (explicit: boolean) => void,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const check = async () => {
    const frame = grab();
    if (frame) {
      try {
        const explicit = isExplicit(await classify(frame));
        if (!stopped) onVerdict(explicit);
      } catch (err) {
        // Say nothing: without a verdict the video simply stays as it is.
        console.warn('Video check failed', err);
      }
    }
    if (!stopped) timer = setTimeout(() => void check(), frame ? CHECK_EVERY_MS : 200);
  };
  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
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
