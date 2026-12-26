import { expect, it } from 'vitest';
import { adultOn, ageOn, isSlip, looksAdult } from '../../web/src/age.ts';

it('finds the 18th birthday', () => {
  expect(adultOn('2008-12-25')).toEqual(new Date(2026, 11, 25));
  expect(adultOn('2008-02-29')).toEqual(new Date(2026, 2, 1));
});

it.each(['', 'x', '2008-02-31', '1800-01-01'])('rejects %j', (value) => {
  expect(adultOn(value)).toBeNull();
});

it('counts years up to the birthday itself', () => {
  expect(ageOn('2000-01-10', new Date(2026, 0, 9))).toBe(25);
  expect(ageOn('2000-01-10', new Date(2026, 0, 10))).toBe(26);
  expect(ageOn('2026-12-22', new Date(2026, 11, 26))).toBe(0);
  expect(ageOn('2027-01-01', new Date(2026, 11, 26))).toBeNull();
  expect(ageOn('0200-01-01', new Date(2026, 11, 26))).toBeNull();
});

it('takes the birthday of a small child for a slip, and that of a schoolchild for an answer', () => {
  const now = new Date(2026, 11, 26);
  expect(isSlip(adultOn('2026-12-22')!, now)).toBe(true);
  expect(isSlip(adultOn('2021-12-27')!, now)).toBe(true);
  expect(isSlip(adultOn('2021-12-26')!, now)).toBe(false);
  expect(isSlip(adultOn('2012-05-03')!, now)).toBe(false);
});

it('goes by the middle guess, and only accepts a face that looks well over 18', () => {
  expect(looksAdult([31, 26, 25, 12, 40])).toBe(true);
  expect(looksAdult([24, 24, 24, 60, 60])).toBe(false);
  expect(looksAdult([24, 26])).toBe(false);
  expect(looksAdult([])).toBe(false);
});
