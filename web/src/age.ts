const ADULT_AGE = 18;
/** Nobody this young types a date, so it is a slip and not an answer. */
const YOUNGEST = 5;
/**
 * Guessing an age from a face is often years off. So a face has to look clearly older than 18
 * before it counts, like the "Challenge 25" rule in shops.
 */
const MUST_LOOK = 25;

function parse(birthday: string): [y: number, m: number, d: number] | null {
  const [y, m, d] = birthday.split('-').map(Number);
  if (!y || !m || !d || y < 1900) return null;
  const born = new Date(y, m - 1, d);
  return born.getMonth() === m - 1 && born.getDate() === d ? [y, m, d] : null;
}

/** The date someone born on `birthday` (YYYY-MM-DD) turns 18, or null if it is not a date. */
export function adultOn(birthday: string): Date | null {
  const born = parse(birthday);
  // Someone born on 29 February turns 18 on 1 March in a year without one.
  return born && new Date(born[0] + ADULT_AGE, born[1] - 1, born[2]);
}

/** How old someone born on `birthday` is, or null if it is not a date or still to come. */
export function ageOn(birthday: string, now: Date): number | null {
  const born = parse(birthday);
  if (!born) return null;
  const [y, m, d] = born;
  const age = now.getFullYear() - y;
  const years = now < new Date(now.getFullYear(), m - 1, d) ? age - 1 : age;
  return years < 0 ? null : years;
}

/** Whether turning 18 on `adult` means a birthday too recent to be anything but a slip. */
export function isSlip(adult: Date, now: Date): boolean {
  const years = ADULT_AGE - YOUNGEST;
  return adult > new Date(now.getFullYear() + years, now.getMonth(), now.getDate());
}

/** Whether these guesses, one for each look at the same face, are enough to call it adult. */
export function looksAdult(guesses: number[]): boolean {
  const sorted = guesses.toSorted((a, b) => a - b);
  const middle = sorted[Math.floor((sorted.length - 1) / 2)];
  return middle !== undefined && middle >= MUST_LOOK;
}
