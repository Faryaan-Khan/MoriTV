import tv from './tv.svg?raw';
import { PREVIEW } from '../../shared/protocol.ts';

const { width, height } = PREVIEW;
/** No colour above this, out of 255, means there is nothing to see. */
const DARK = 24;

/** Shrinks what the camera shows to a few hundred dots, for the other person to see meanwhile. */
export function takePreview(video: HTMLVideoElement): string | null {
  const { videoWidth: w, videoHeight: h } = video;
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !w || !h) return null;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  // The middle of the picture, in the shape of the preview.
  const scale = Math.min(w / width, h / height);
  const [cropW, cropH] = [width * scale, height * scale];
  ctx.drawImage(video, (w - cropW) / 2, (h - cropH) / 2, cropW, cropH, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  // A camera that is still waking up gives a black picture first.
  if (!data.some((value, i) => i % 4 < 3 && value > DARK)) return null;
  let bytes = '';
  for (let i = 0; i < data.length; i += 4) {
    bytes += String.fromCharCode(data[i]!, data[i + 1]!, data[i + 2]!);
  }
  return btoa(bytes);
}

/**
 * What the stranger's screen shows while there is no video: our TV looking around for someone,
 * then a blurred still of the person who is being connected.
 */
export function createBackdrop(seeker: HTMLElement, canvas: HTMLCanvasElement) {
  Object.assign(canvas, PREVIEW);
  const ctx = canvas.getContext('2d')!;
  seeker.innerHTML = tv;

  return {
    /** Nobody here. */
    empty() {
      seeker.hidden = false;
      canvas.hidden = true;
    },
    person(pixels: string) {
      const bytes = atob(pixels);
      if (bytes.length !== width * height * 3) return;
      const image = ctx.createImageData(width, height);
      for (let from = 0, to = 0; from < bytes.length; to += 4) {
        for (let c = 0; c < 3; c++) image.data[to + c] = bytes.charCodeAt(from++);
        image.data[to + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      canvas.classList.remove('gone');
      canvas.hidden = false;
      seeker.hidden = true;
    },
    /** The video is playing underneath, still blurred. */
    clear() {
      seeker.hidden = true;
      canvas.classList.add('gone');
    },
  };
}
