/**
 * The start and the end of what someone wrote are kept for reports. Filler typed after a
 * threat has to get through the end before it hides anything, and never reaches the start.
 */
const FIRST_LINES_KEPT = 50;
const LAST_LINES_KEPT = 150;

/** People report just after leaving, so what happened is remembered for a while. */
export const REPORT_WINDOW_MS = 10 * 60_000;

/** Adds a line, dropping one from the middle if there are too many. */
export function keep<T>(lines: T[], line: T): void {
  lines.push(line);
  if (lines.length > FIRST_LINES_KEPT + LAST_LINES_KEPT) lines.splice(FIRST_LINES_KEPT, 1);
}
