const ADULT_AGE = 18;

/** The date someone born on `birthday` (YYYY-MM-DD) turns 18, or null if it is not a date. */
export function adultOn(birthday: string): Date | null {
  const [y, m, d] = birthday.split('-').map(Number);
  if (!y || !m || !d || y < 1900) return null;
  const born = new Date(y, m - 1, d);
  if (born.getMonth() !== m - 1 || born.getDate() !== d) return null;
  // Someone born on 29 February turns 18 on 1 March in a year without one.
  return new Date(y + ADULT_AGE, m - 1, d);
}
