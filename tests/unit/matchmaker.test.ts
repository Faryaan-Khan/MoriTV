import { describe, expect, it } from 'vitest';
import { Matchmaker, RELAX_AFTER_MS, type Candidate } from '../../server/matchmaker.ts';
import type { Interest, Lang } from '../../shared/protocol.ts';

const person = (
  device: string,
  langs: Lang[] = ['mfe'],
  interests: Interest[] = [],
): Candidate => ({ device, profile: { langs, interests } });

function queue(...people: Candidate[]) {
  const m = new Matchmaker<Candidate>();
  for (const p of people) m.add(p, 0);
  return m;
}

describe('Matchmaker', () => {
  it('pairs two people and empties the queue', () => {
    const [a, b] = [person('a'), person('b')];
    const m = queue(a, b);
    expect(m.match(0)).toEqual([[a, b]]);
    expect(m.waiting).toBe(0);
  });

  it('never pairs a browser with itself, however long it waits', () => {
    expect(queue(person('a'), person('a')).match(RELAX_AFTER_MS * 10)).toEqual([]);
  });

  it('prefers shared interests over queue order', () => {
    const a = person('a', ['mfe'], ['music', 'food']);
    const b = person('b');
    const c = person('c', ['mfe'], ['music']);
    const m = queue(a, b, c);
    expect(m.match(0)).toEqual([[a, c]]);
    expect(m.waiting).toBe(1);
  });

  it('waits for a shared language, then takes anyone', () => {
    const m = queue(person('a', ['mfe']), person('b', ['en']));
    expect(m.match(RELAX_AFTER_MS - 1)).toEqual([]);
    expect(m.match(RELAX_AFTER_MS)).toHaveLength(1);
  });

  it('avoids an instant rematch, but allows it if nobody else turns up', () => {
    const [a, b] = [person('a'), person('b')];
    const m = queue(a, b);
    m.match(0);
    m.add(a, 1_000);
    m.add(b, 1_000);
    expect(m.match(1_000)).toEqual([]);
    expect(m.match(1_000 + RELAX_AFTER_MS)).toHaveLength(1);
  });

  it('prefers someone new over someone already met once rules relax', () => {
    const [a, b, c] = [person('a'), person('b'), person('c')];
    const m = queue(a, b);
    m.match(0);
    m.add(a, 0);
    m.add(b, 0);
    m.add(c, RELAX_AFTER_MS);
    expect(m.match(RELAX_AFTER_MS)).toEqual([[a, c]]);
  });

  it('never pairs people who blocked each other', () => {
    const m = queue(person('a'), person('b'));
    m.block('b', 'a');
    expect(m.match(RELAX_AFTER_MS * 100)).toEqual([]);
  });
});
