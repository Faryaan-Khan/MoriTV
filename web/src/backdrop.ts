import { PREVIEW } from '../../shared/protocol.ts';

const SNOW = { width: 320, height: 240 };
const SNOW_FRAME_MS = 70;
const { width, height } = PREVIEW;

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
  let bytes = '';
  for (let i = 0; i < data.length; i += 4) {
    bytes += String.fromCharCode(data[i]!, data[i + 1]!, data[i + 2]!);
  }
  return btoa(bytes);
}

/**
 * What the stranger's screen shows while there is no video: the snow of an untuned TV, then a
 * blurred still of the person who is being connected.
 */
export function createBackdrop(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let timer = 0;

  function drawSnow() {
    const image = ctx.createImageData(SNOW.width, SNOW.height);
    const dots = new Uint32Array(image.data.buffer);
    for (let i = 0; i < dots.length; i++) {
      const grey = 18 + ((Math.random() * 70) | 0);
      dots[i] = 0xff000000 | (grey << 16) | (grey << 8) | grey;
    }
    ctx.putImageData(image, 0, 0);
  }

  function show(what: 'snow' | 'person', size: { width: number; height: number }) {
    clearInterval(timer);
    Object.assign(canvas, size);
    canvas.className = `backdrop ${what}`;
  }

  return {
    /** Nobody here. The snow stands still while paused. */
    snow(moving: boolean) {
      show('snow', SNOW);
      drawSnow();
      if (moving && !calm.matches) timer = window.setInterval(drawSnow, SNOW_FRAME_MS);
    },
    person(pixels: string) {
      const bytes = atob(pixels);
      if (bytes.length !== width * height * 3) return;
      show('person', PREVIEW);
      const image = ctx.createImageData(width, height);
      for (let from = 0, to = 0; from < bytes.length; to += 4) {
        for (let c = 0; c < 3; c++) image.data[to + c] = bytes.charCodeAt(from++);
        image.data[to + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    },
    /** The real video is playing underneath, still blurred. */
    clear() {
      clearInterval(timer);
      canvas.classList.add('gone');
    },
  };
}
