import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import {
  INTERESTS,
  LANGS,
  PLACES,
  REPORT_REASONS,
  type Interest,
  type Lang,
  type Place,
  type Profile,
  type ReportReason,
} from '../../shared/protocol.ts';
import { adultOn } from './age.ts';
import {
  INTEREST_NAMES,
  LANG_NAMES,
  REASON_NAMES,
  RULES,
  TEXT,
  placeName,
  type Text,
} from './i18n.ts';
import { Session, type Matched } from './session.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const lobby = $('lobby');
const room = $('room');
const joinForm = $<HTMLFormElement>('join');
const joinError = $('join-error');
const birthday = $<HTMLInputElement>('birthday');
const placeSelect = $<HTMLSelectElement>('place');
const uiLang = $<HTMLSelectElement>('ui-lang');
const local = $<HTMLVideoElement>('local');
const remote = $<HTMLVideoElement>('remote');
const testcard = $('testcard');
const statusLine = $('status');
const reveal = $<HTMLButtonElement>('reveal');
const tag = $('tag');
const log = $<HTMLOListElement>('log');
const chatText = $<HTMLInputElement>('chat-text');
const reportButton = $<HTMLButtonElement>('report');
const reportDialog = $<HTMLDialogElement>('report-dialog');

const UNDERAGE_KEY = 'moritv.adultOn';
const LANG_KEY = 'moritv.lang';
const PROFILE_KEY = 'moritv.profile';
const REMATCH_DELAY_MS = 1_500;

let lang: Lang = 'mfe';
let session: Session | null = null;
let media: MediaStream | null = null;
let rematch = 0;
let statusText: Text = 'searching';

const t = (key: Text) => TEXT[lang][key];

// Language

function chips(parent: HTMLElement, names: Record<string, string>, ids: readonly string[]) {
  const checked = new Set(values(parent));
  parent.replaceChildren(
    ...ids.map((id) => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = id;
      input.checked = checked.has(id);
      label.append(input, names[id]!);
      return label;
    }),
  );
}

const values = (parent: HTMLElement) =>
  [...parent.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value);

function setLang(next: Lang) {
  lang = next;
  localStorage.setItem(LANG_KEY, next);
  document.documentElement.lang = next;
  uiLang.value = next;
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]')) {
    el.textContent = t(el.dataset.t as Text);
  }
  chatText.placeholder = t('write');
  chatText.setAttribute('aria-label', t('write'));
  statusLine.textContent = t(statusText);

  chips($('langs'), LANG_NAMES, LANGS);
  chips($('interests'), INTEREST_NAMES[next], INTERESTS);

  const place = placeSelect.value;
  placeSelect.replaceChildren(
    new Option(t('noPlace'), ''),
    ...PLACES.map((p) => new Option(placeName(next, p), p)),
  );
  placeSelect.value = place;

  $('reasons').replaceChildren(
    ...REPORT_REASONS.map((reason) => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      Object.assign(input, { type: 'radio', name: 'reason', value: reason, required: true });
      label.append(input, REASON_NAMES[next][reason]);
      return label;
    }),
  );
  $('rules-list').replaceChildren(
    ...RULES[next].map((rule) => {
      const li = document.createElement('li');
      li.textContent = rule;
      return li;
    }),
  );
}

// Lobby

function restore() {
  const savedLang = localStorage.getItem(LANG_KEY) as Lang | null;
  const browser = navigator.languages.map((l) => l.slice(0, 2)).find((l) => l === 'fr');
  setLang(savedLang && LANGS.includes(savedLang) ? savedLang : browser ? 'fr' : 'mfe');

  let saved: Partial<Profile> = {};
  try {
    saved = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}') as Partial<Profile>;
  } catch {
    // Not worth bothering anyone about: they pick again.
  }
  for (const [id, list] of [
    ['langs', saved.langs ?? ['mfe']],
    ['interests', saved.interests ?? []],
  ] as const) {
    for (const input of $(id).querySelectorAll('input')) {
      input.checked = (list as string[]).includes(input.value);
    }
  }
  placeSelect.value = saved.place ?? '';
}

/** Null when this person may not come in. Someone who fails cannot just try another date. */
function checkAge(): Text | null {
  const stored = Number(localStorage.getItem(UNDERAGE_KEY) ?? 0);
  if (stored > Date.now()) return 'tooYoung';
  const adult = adultOn(birthday.value);
  if (!adult || adult.getFullYear() > new Date().getFullYear() + 18) return 'badDate';
  if (adult.getTime() <= Date.now()) return null;
  localStorage.setItem(UNDERAGE_KEY, String(adult.getTime()));
  return 'tooYoung';
}

async function start() {
  joinError.textContent = '';
  const ageProblem = checkAge();
  if (ageProblem) return void (joinError.textContent = t(ageProblem));

  const profile: Profile = {
    langs: values($('langs')) as Lang[],
    interests: values($('interests')) as Interest[],
    ...(placeSelect.value ? { place: placeSelect.value as Place } : {}),
  };
  if (!profile.langs.length) return void (joinError.textContent = t('pickLang'));
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));

  const button = joinForm.querySelector<HTMLButtonElement>('.primary')!;
  button.disabled = true;
  try {
    media = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { max: 30 } },
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    joinError.textContent = t('noCamera');
    return;
  } finally {
    button.disabled = false;
  }
  for (const track of media.getTracks()) {
    // Only fires when the device goes away, not when we stop the track ourselves.
    track.addEventListener('ended', () => stop(t('noCamera')));
  }
  local.srcObject = media;
  for (const id of ['mic', 'cam']) $(id).setAttribute('aria-pressed', 'true');
  log.replaceChildren();
  lobby.hidden = true;
  room.hidden = false;
  setStatus('searching');
  session = new Session(profile, media, events);
}

function stop(message = '') {
  clearTimeout(rematch);
  session?.close();
  session = null;
  media?.getTracks().forEach((track) => track.stop());
  media = null;
  local.srcObject = remote.srcObject = null;
  reportButton.disabled = true;
  if (reportDialog.open) reportDialog.close('cancel');
  room.hidden = true;
  lobby.hidden = false;
  joinError.textContent = message;
}

// Room

function setStatus(key: Text) {
  statusText = key;
  statusLine.textContent = t(key);
}

function say(text: string, who: 'me' | 'them' | 'system') {
  const li = document.createElement('li');
  li.className = who;
  li.textContent = text;
  log.append(li);
  while (log.childElementCount > 200) log.firstElementChild!.remove();
  log.scrollTop = log.scrollHeight;
}

function clearStranger() {
  remote.srcObject = null;
  remote.classList.add('covered');
  reveal.hidden = true;
  tag.hidden = true;
  testcard.hidden = false;
}

function next() {
  if (!session) return;
  clearTimeout(rematch);
  clearStranger();
  session.next();
}

const events = {
  online(count: number) {
    $('online').textContent = String(count);
    $('online').parentElement!.hidden = count === 0;
  },
  searching() {
    clearStranger();
    setStatus('searching');
  },
  matched(info: Matched) {
    log.replaceChildren();
    reportButton.disabled = false;
    setStatus('connecting');
    if (info.place) {
      tag.textContent = placeName(lang, info.place);
      tag.hidden = false;
    }
    if (info.interests.length) {
      const names = info.interests.map((i) => INTEREST_NAMES[lang][i]).join(', ');
      say(`${t('bothLike')}: ${names}`, 'system');
    }
  },
  stream(stream: MediaStream) {
    remote.srcObject = stream;
  },
  connected() {
    testcard.hidden = true;
    statusLine.textContent = '';
    // Strangers start blurred. Nobody should be shown something they did not choose to see.
    reveal.hidden = false;
    say(t('connected'), 'system');
  },
  chat(text: string) {
    say(text, 'them');
  },
  ended(why: 'left' | 'failed') {
    clearStranger();
    setStatus(why === 'left' ? 'ended' : 'failed');
    // Give people a moment, and wait while they are writing a report.
    clearTimeout(rematch);
    rematch = window.setTimeout(() => !reportDialog.open && next(), REMATCH_DELAY_MS);
  },
  offline() {
    clearStranger();
    setStatus('offline');
  },
  notice(kind: 'reported' | 'too-fast' | 'too-many-connections') {
    if (kind === 'too-many-connections') return stop(t('tooMany'));
    say(t(kind === 'reported' ? 'reported' : 'tooFast'), 'system');
    if (kind === 'too-fast' && !session?.matched) {
      clearTimeout(rematch);
      rematch = window.setTimeout(next, REMATCH_DELAY_MS * 2);
    }
  },
  banned(until: number) {
    stop(`${t('banned')} ${new Date(until).toLocaleString(lang === 'en' ? 'en-GB' : 'fr-FR')}.`);
  },
};

// Wiring

uiLang.addEventListener('change', () => setLang(uiLang.value as Lang));
joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void start();
});
$('stop').addEventListener('click', () => stop());
$('next').addEventListener('click', next);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.isComposing && session && !document.querySelector('dialog[open]'))
    next();
});
reveal.addEventListener('click', () => {
  remote.classList.remove('covered');
  reveal.hidden = true;
});
for (const [id, kind] of [
  ['mic', 'audio'],
  ['cam', 'video'],
] as const) {
  $(id).addEventListener('click', () => {
    const track = media?.getTracks().find((m) => m.kind === kind);
    if (!track) return;
    track.enabled = !track.enabled;
    $(id).setAttribute('aria-pressed', String(track.enabled));
  });
}
$<HTMLFormElement>('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatText.value.trim();
  if (!text || !session?.chat(text)) return;
  say(text, 'me');
  chatText.value = '';
});
for (const button of document.querySelectorAll<HTMLElement>('[data-open]')) {
  button.addEventListener('click', () => $<HTMLDialogElement>(button.dataset.open!).showModal());
}

let reporting: string | null = null;
reportButton.addEventListener('click', () => {
  reporting = session?.lastMatch ?? null;
  if (!reporting) return;
  reportDialog.returnValue = 'cancel';
  reportDialog.querySelector('form')!.reset();
  reportDialog.showModal();
});
reportDialog.addEventListener('close', () => {
  if (!session || !reporting) return;
  const wasCurrent = session.matched && session.lastMatch === reporting;
  const action = reportDialog.returnValue;
  if (action === 'report') {
    const reason = reportDialog.querySelector<HTMLInputElement>('[name=reason]:checked')!.value;
    session.report(
      reporting,
      reason as ReportReason,
      $<HTMLTextAreaElement>('details').value.trim(),
    );
  } else if (action === 'block') {
    session.block(reporting);
  }
  reporting = null;
  if (action !== 'cancel' ? wasCurrent || !session.matched : !session.matched) next();
});

restore();
clearStranger();
birthday.max = new Date().toISOString().slice(0, 10);
void fetch('/api/stats')
  .then((r) => r.json())
  .then((s: { online: number }) => events.online(s.online))
  .catch(() => undefined);
