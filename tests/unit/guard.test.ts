import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createJudge,
  isExplicit,
  watch,
  type Classify,
  type Prediction,
  type Verdict,
} from '../../web/src/guard.ts';

const p = (className: string, probability: number): Prediction => ({ className, probability });
const frame = {} as ImageData;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('adds the explicit classes together', () => {
  expect(isExplicit([p('Neutral', 0.9), p('Porn', 0.1)])).toBe(false);
  expect(isExplicit([p('Porn', 0.3), p('Hentai', 0.25), p('Neutral', 0.45)])).toBe(true);
  expect(isExplicit([p('Sexy', 0.95)])).toBe(false);
});

describe('watch', () => {
  function run(classify: Classify, grab: () => ImageData | null = () => frame) {
    const verdicts: Verdict[] = [];
    const stop = watch(grab, classify, (v) => verdicts.push(v));
    return { verdicts, stop };
  }

  it('waits for a first frame, looks often at first, and stops when told', async () => {
    const frames = [null, frame];
    const { verdicts, stop } = run(
      async () => [p('Porn', verdicts.length === 1 ? 1 : 0)],
      () => (frames.length ? frames.shift()! : frame),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(verdicts).toEqual(['clean']);
    await vi.advanceTimersByTimeAsync(400);
    expect(verdicts).toEqual(['clean', 'explicit']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(verdicts.length).toBeGreaterThan(15);
    stop();
    const count = verdicts.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(verdicts).toHaveLength(count);
  });

  it('has no verdict when the model breaks or never answers', async () => {
    const broken = run(() => Promise.reject(new Error('no memory')));
    const silent = run(() => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(broken.verdicts[0]).toBe('unknown');
    expect(silent.verdicts).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(silent.verdicts).toEqual(['unknown']);
  });

  it('asks one question at a time, and carries on after a slow answer', async () => {
    const classify = vi.fn(
      () => new Promise<Prediction[]>((resolve) => setTimeout(() => resolve([]), 8_000)),
    );
    const { verdicts } = run(classify);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(classify).toHaveBeenCalledTimes(1);
    expect(verdicts).toEqual(['unknown']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(classify).toHaveBeenCalledTimes(2);
  });

  it('says nothing after being stopped in the middle of a check', async () => {
    const { verdicts, stop } = run(async () => [p('Porn', 1)]);
    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(verdicts).toEqual([]);
  });
});

describe('createJudge', () => {
  const play = (...verdicts: Verdict[]) => {
    const changes: string[] = [];
    const judge = createJudge((state) => changes.push(state));
    verdicts.forEach(judge);
    return changes;
  };

  it('shows a video after two clean checks in a row', () => {
    expect(play('clean')).toEqual([]);
    expect(play('clean', 'clean', 'clean')).toEqual(['clear']);
    expect(play('clean', 'unknown', 'clean')).toEqual(['unknown']);
  });

  it('covers it again when it turns explicit, and wants three clean checks after that', () => {
    expect(play('clean', 'clean', 'explicit', 'explicit', 'clean', 'clean')).toEqual([
      'clear',
      'explicit',
    ]);
    expect(play('explicit', 'clean', 'clean', 'clean')).toEqual(['explicit', 'clear']);
  });

  it('covers it once when the check stops working', () => {
    expect(play('clean', 'clean', 'unknown', 'unknown', 'unknown')).toEqual(['clear', 'unknown']);
  });
});
