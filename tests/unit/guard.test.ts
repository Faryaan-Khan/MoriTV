import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isExplicit, watch, type Prediction } from '../../web/src/guard.ts';

const p = (className: string, probability: number): Prediction => ({ className, probability });
const frame = {} as ImageData;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('adds the explicit classes together', () => {
  expect(isExplicit([p('Neutral', 0.9), p('Porn', 0.1)])).toBe(false);
  expect(isExplicit([p('Porn', 0.3), p('Hentai', 0.25), p('Neutral', 0.45)])).toBe(true);
  expect(isExplicit([p('Sexy', 0.95)])).toBe(false);
});

it('waits for a first frame, keeps checking, and stops when told', async () => {
  const frames = [null, frame, frame, frame];
  const scores = [0, 1];
  const verdicts: boolean[] = [];
  const stop = watch(
    () => frames.shift() ?? null,
    async () => [p('Porn', scores.shift() ?? 0)],
    (explicit) => verdicts.push(explicit),
  );
  await vi.advanceTimersByTimeAsync(200);
  expect(verdicts).toEqual([false]);
  await vi.advanceTimersByTimeAsync(1_500);
  expect(verdicts).toEqual([false, true]);
  stop();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(verdicts).toHaveLength(2);
});

it('gives no verdict after being stopped mid-check, and survives a broken model', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const onVerdict = vi.fn();
  watch(
    () => frame,
    () => Promise.reject(new Error('no webgl')),
    onVerdict,
  );
  const stop = watch(
    () => frame,
    async () => [p('Porn', 1)],
    onVerdict,
  );
  stop();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(onVerdict).not.toHaveBeenCalled();
});
