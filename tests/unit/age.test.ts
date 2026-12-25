import { expect, it } from 'vitest';
import { adultOn } from '../../web/src/age.ts';

it('finds the 18th birthday', () => {
  expect(adultOn('2008-12-25')).toEqual(new Date(2026, 11, 25));
  expect(adultOn('2008-02-29')).toEqual(new Date(2026, 2, 1));
});

it.each(['', 'x', '2008-02-31', '1800-01-01'])('rejects %j', (value) => {
  expect(adultOn(value)).toBeNull();
});
