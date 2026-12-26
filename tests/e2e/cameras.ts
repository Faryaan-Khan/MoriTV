import { expect, type Locator, type Page } from '@playwright/test';

/** Three cameras: one made by an app, the built-in one, and a covered one. Only the second sees. */
export async function withThreeCameras(page: Page) {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const names = {
      app: 'EShare Virtual Camera',
      builtIn: 'HP Wide Vision Camera',
      covered: 'USB Camera',
    };
    navigator.mediaDevices.enumerateDevices = async () =>
      Object.entries(names).map(([deviceId, label]) => ({
        ...{ deviceId, label, kind: 'videoinput', groupId: '' },
        toJSON: () => '',
      }));
    navigator.mediaDevices.getUserMedia = async (asked) => {
      const { deviceId, ...video } = asked!.video as MediaTrackConstraints;
      const { exact, ideal } = (deviceId ?? {}) as { exact?: string; ideal?: string };
      const id = (exact ?? ideal ?? 'app') as keyof typeof names;
      const stream = await real({ ...asked, video });
      let [track] = stream.getVideoTracks();
      if (id !== 'builtIn') {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d')!;
        setInterval(() => ctx.fillRect(0, 0, 300, 150), 100);
        stream.removeTrack(track!);
        track!.stop();
        [track] = canvas.captureStream().getVideoTracks();
        stream.addTrack(track!);
      }
      Object.defineProperty(track, 'label', { value: names[id] });
      track!.getSettings = () => ({ deviceId: id });
      return stream;
    };
  });
}

/** How bright the brightest part of a video is, from 0 to 255. */
export const brightness = (video: Locator) =>
  video.evaluate((v: HTMLVideoElement) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 8 });
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(v, 0, 0, 8, 8);
    return Math.max(...ctx.getImageData(0, 0, 8, 8).data.filter((_, i) => i % 4 < 3));
  });

/** Watches for a while, because a camera that wrongly comes on takes a moment to arrive. */
export async function staysDark(video: Locator) {
  await expect.poll(() => brightness(video)).toBeLessThan(40);
  for (let i = 0; i < 20; i++) {
    await video.page().waitForTimeout(100);
    expect(await brightness(video)).toBeLessThan(40);
  }
}
