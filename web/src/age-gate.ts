import { adultOn, ageOn, isSlip, looksAdult } from './age.ts';
import type { Text } from './i18n.ts';
import { openFrom } from './motion.ts';

/** When the person who gave a birthday under 18 turns 18. Until then, only a face check helps. */
const UNDERAGE_KEY = 'moritv.adultOn';
/** When a face check that said no can be tried again. */
const RETRY_KEY = 'moritv.faceCheckAfter';
const RETRY_AFTER_MS = 24 * 60 * 60 * 1_000;
const LOOKS = 9;
const PAUSE_MS = 400;
const NO_FACE_MS = 20_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const after = (key: string) => Number(localStorage.getItem(key) ?? 0);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks for a birthday, remembers one under 18, and lets adults undo that with a face check. */
export function createAgeGate(t: (key: Text) => string, onPass: () => void) {
  const birthday = $<HTMLInputElement>('birthday');
  const years = $('years');
  const prove = $<HTMLButtonElement>('prove-age');
  const dialog = $<HTMLDialogElement>('age-check');
  const video = $<HTMLVideoElement>('age-video');
  const status = $('age-status');
  const begin = $<HTMLButtonElement>('age-begin');
  let stream: MediaStream | null = null;
  /** Goes up each time the dialog closes, so a check still under way knows it is over. */
  let round = 0;

  const say = (key: Text | null) => {
    if (key) status.dataset.t = key;
    else delete status.dataset.t;
    status.textContent = key ? t(key) : '';
  };

  function showYears() {
    const age = ageOn(birthday.value, new Date());
    years.textContent = age === null ? '' : t('yearsOld').replace('{n}', String(age));
  }

  function stopCamera() {
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    video.parentElement!.hidden = true;
  }

  /** True or false once the face was seen often enough, null if it never was. */
  async function look(mine: number): Promise<boolean | null> {
    const guess = await (await import('./face-age.ts')).loadFaceAge();
    if (mine !== round) return null;
    say('ageLooking');
    const guesses: number[] = [];
    let lastSeen = Date.now();
    while (mine === round && guesses.length < LOOKS) {
      const age = await guess(video);
      if (age !== null) {
        guesses.push(age);
        lastSeen = Date.now();
        say('ageLooking');
      } else if (Date.now() - lastSeen > NO_FACE_MS) return null;
      else if (Date.now() - lastSeen > 2_000) say('ageNoFace');
      await wait(PAUSE_MS);
    }
    return mine === round ? looksAdult(guesses) : null;
  }

  async function check() {
    const mine = round;
    begin.disabled = true;
    say('openingCamera');
    try {
      const opened = await navigator.mediaDevices
        .getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } } })
        .catch(() => null);
      if (mine !== round) return void opened?.getTracks().forEach((track) => track.stop());
      if (!opened) return say('ageNoCamera');
      stream = opened;
      video.srcObject = opened;
      video.parentElement!.hidden = false;
      say('ageLoading');
      await video.play();

      const adult = await look(mine);
      if (mine !== round) return;
      stopCamera();
      if (adult === null) return say('ageNoFace');
      if (!adult) {
        localStorage.setItem(RETRY_KEY, String(Date.now() + RETRY_AFTER_MS));
        begin.hidden = true;
        return say('ageRefused');
      }
      localStorage.removeItem(UNDERAGE_KEY);
      localStorage.removeItem(RETRY_KEY);
      birthday.value = '';
      showYears();
      prove.hidden = true;
      dialog.close();
      onPass();
      birthday.focus();
    } catch (err) {
      console.warn('Age check failed', err);
      if (mine !== round) return;
      stopCamera();
      say('ageFailed');
    } finally {
      if (mine === round) begin.disabled = false;
    }
  }

  birthday.max = new Date().toISOString().slice(0, 10);
  birthday.addEventListener('input', showYears);
  begin.addEventListener('click', () => void check());
  prove.addEventListener('click', () => {
    const waiting = after(RETRY_KEY) > Date.now();
    begin.hidden = waiting;
    begin.disabled = false;
    say(waiting ? 'ageRefused' : null);
    openFrom(dialog, prove);
  });
  dialog.addEventListener('close', () => {
    round++;
    stopCamera();
  });

  return {
    translate: showYears,
    /** Null when this person may come in. Someone who fails cannot just try another date. */
    check(): Text | null {
      const now = new Date();
      const stored = new Date(after(UNDERAGE_KEY));
      if (isSlip(stored, now)) localStorage.removeItem(UNDERAGE_KEY);
      else if (stored > now) {
        prove.hidden = false;
        return 'blocked';
      }
      prove.hidden = true;
      const adult = adultOn(birthday.value);
      if (!adult || ageOn(birthday.value, now) === null) return 'badDate';
      if (isSlip(adult, now)) return 'tooRecent';
      if (adult <= now) return null;
      localStorage.setItem(UNDERAGE_KEY, String(adult.getTime()));
      prove.hidden = false;
      return 'tooYoung';
    },
  };
}
