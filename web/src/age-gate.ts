import { adultOn, ageOn, isSlip } from './age.ts';
import type { Text } from './i18n.ts';

/** When the person who gave a birthday under 18 turns 18. */
const UNDERAGE_KEY = 'moritv.adultOn';

/** Asks for a birthday, and remembers one under 18. */
export function createAgeGate(t: (key: Text) => string) {
  const birthday = document.getElementById('birthday') as HTMLInputElement;
  const years = document.getElementById('years')!;

  function showYears() {
    const age = ageOn(birthday.value, new Date());
    years.textContent = age === null ? '' : t('yearsOld').replace('{n}', String(age));
  }

  birthday.max = new Date().toISOString().slice(0, 10);
  birthday.addEventListener('input', showYears);

  return {
    translate: showYears,
    /** Null when this person may come in. Someone who fails cannot just try another date. */
    check(): Text | null {
      const now = new Date();
      const stored = new Date(Number(localStorage.getItem(UNDERAGE_KEY) ?? 0));
      if (isSlip(stored, now)) localStorage.removeItem(UNDERAGE_KEY);
      else if (stored > now) return 'blocked';
      const adult = adultOn(birthday.value);
      if (!adult || ageOn(birthday.value, now) === null) return 'badDate';
      if (isSlip(adult, now)) return 'tooRecent';
      if (adult <= now) return null;
      localStorage.setItem(UNDERAGE_KEY, String(adult.getTime()));
      return 'tooYoung';
    },
  };
}
