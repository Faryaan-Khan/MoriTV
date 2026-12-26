import '@fontsource-variable/rubik';
import './style.css';
import {
  INTERESTS,
  LANGS,
  REPORT_REASONS,
  type Interest,
  type Lang,
  type Origin,
  type Profile,
  type Region,
  type ReportReason,
} from '../../shared/protocol.ts';
import { adultOn } from './age.ts';
import { createBackdrop, takePreview } from './backdrop.ts';
import { deviceButton } from './devices.ts';
import { INTEREST_NAMES, LANG_NAMES, REASON_NAMES, RULES, TEXT, type Text } from './i18n.ts';
import { accuseOnce, type Accusation, type Target } from './link.ts';
import { openFrom, pulse } from './motion.ts';
import { originLabel, originName } from './origin.ts';
import { findRegion, notForever } from './region.ts';
import { Session, canReport, type Matched, type PastMatch, untilTooLate } from './session.ts';
import { SpaceView, type SpaceMode } from './space-view.ts';
import { createVeil, prepareVideoCheck } from './veil.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const lobby = $('lobby');
const room = $('room');
const joinForm = $<HTMLFormElement>('join');
const joinError = $('join-error');
const birthday = $<HTMLInputElement>('birthday');
const uiLang = $<HTMLSelectElement>('ui-lang');
const local = $<HTMLVideoElement>('local');
const remote = $<HTMLVideoElement>('remote');
const statusLine = $('status');
const reveal = $<HTMLButtonElement>('reveal');
const tag = $('tag');
const log = $<HTMLOListElement>('log');
const chatText = $<HTMLInputElement>('chat-text');
const myTag = $('my-tag');
const reportButton = $<HTMLButtonElement>('report');
const reportLast = $<HTMLButtonElement>('report-last');
const reportDialog = $<HTMLDialogElement>('report-dialog');

const UNDERAGE_KEY = 'moritv.adultOn';
const LANG_KEY = 'moritv.lang';
const PROFILE_KEY = 'moritv.profile';
const REMATCH_DELAY_MS = 1_500;

let lang: Lang = 'mfe';
let session: Session | null = null;
let media: MediaStream | null = null;
let previewRetry: number | undefined;
let rematch = 0;
let paused = false;
/** The country this visitor connects from, if the server can tell. */
let country: string | null = null;
let myOrigin: Origin | null = null;
let strangerOrigin: Origin | null = null;
/** The last person met before leaving, so they can still be reported from the lobby. */
let lastPerson: PastMatch | null = null;
let hideReportLast = 0;
let statusText: Text = 'searching';

const t = (key: Text) => TEXT[lang][key];

const veil = createVeil(remote, reveal, (label) => {
  reveal.dataset.t = label;
  reveal.textContent = t(label);
});

const backdrop = createBackdrop($('seeker'), $<HTMLCanvasElement>('backdrop'));
const showDevices = [
  deviceButton($<HTMLButtonElement>('mic'), 'mic', () => media),
  deviceButton($<HTMLButtonElement>('cam'), 'cam', () => media),
];

const spaces = new SpaceView({
  t,
  originName: (from) => originName(lang, from),
  originLabel: (from) => originLabel(lang, from),
  openReport: (target, button) => openReport(button, target, null),
  openCamera,
  online: (count) => events.online(count),
  bannedText: (until) => bannedText(until),
  exit(message) {
    lobby.hidden = false;
    joinError.textContent = message;
  },
});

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
  for (const el of document.querySelectorAll<HTMLElement>('[data-t-label]')) {
    el.title = t(el.dataset.tLabel as Text);
    el.setAttribute('aria-label', el.title);
  }
  showTags();
  chatText.placeholder = t('write');
  chatText.setAttribute('aria-label', t('write'));
  statusLine.textContent = t(statusText);
  spaces.translate();
  showMode();

  chips($('langs'), LANG_NAMES, LANGS);
  chips($('interests'), INTEREST_NAMES[next], INTERESTS);
  showLiked();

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
  showLiked();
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

/** The camera and microphone, or null if the person or the device says no. */
async function openCamera(video: MediaTrackConstraints): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video,
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    return null;
  }
}

const mode = () => (values($('modes'))[0] ?? 'one') as 'one' | SpaceMode;

const showMode = () =>
  showStart(({ one: 'start', group: 'startGroup', live: 'startLive' } as const)[mode()]);

/** The button itself says what is happening, from the moment it is pressed. */
function showStart(key: Text) {
  const button = $('start');
  button.dataset.t = key;
  button.textContent = t(key);
}

function showLiked() {
  const names = values($('interests')).map((i) => INTEREST_NAMES[lang][i as Interest]);
  $('liked').textContent = names.join(', ');
}
$('interests').addEventListener('change', showLiked);
$('modes').addEventListener('change', showMode);

const readProfile = (): Profile => ({
  langs: values($('langs')) as Lang[],
  interests: values($('interests')) as Interest[],
});

async function addRegion(profile: Profile, finding: Promise<Region | null> | null) {
  if (!finding) return;
  showStart('locating');
  const region = await notForever(finding);
  if (region) profile.region = region;
}

async function start() {
  joinError.textContent = '';
  const ageProblem = checkAge();
  if (ageProblem) return void (joinError.textContent = t(ageProblem));

  const profile = readProfile();
  if (!profile.langs.length) return void (joinError.textContent = t('pickLang'));
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));

  const button = $<HTMLButtonElement>('start');
  const chosen = mode();
  button.disabled = true;
  $('lobby-note').textContent = '';
  // Both questions at once, so nobody waits for one and then the other.
  if (chosen !== 'live') showStart('openingCamera');
  const finding = country === null || country === 'MU' ? findRegion() : null;
  if (chosen !== 'one') {
    await addRegion(profile, finding);
    const started = await spaces.start(chosen, profile);
    button.disabled = false;
    showMode();
    if (started) lobby.hidden = true;
    else joinError.textContent = t('noCamera');
    return;
  }
  media = await openCamera({
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { max: 30 },
  });
  if (!media) {
    button.disabled = false;
    showMode();
    return void (joinError.textContent = t('noCamera'));
  }
  await addRegion(profile, finding);
  button.disabled = false;
  showMode();
  // The device can go away during that wait, before anyone listens for it.
  if (media.getTracks().some((track) => track.readyState === 'ended')) {
    media.getTracks().forEach((track) => track.stop());
    media = null;
    return void (joinError.textContent = t('noCamera'));
  }
  for (const track of media.getTracks()) {
    // Only fires when the device goes away, not when we stop the track ourselves.
    track.addEventListener('ended', () => leave(t('noCamera')));
  }
  local.srcObject = media;
  for (const show of showDevices) show();
  log.replaceChildren();
  lobby.hidden = true;
  room.hidden = false;
  setPaused(false);
  setStatus('searching');
  backdrop.empty();
  void prepareVideoCheck();
  session = new Session(profile, media, events, lastPerson);
  setLastPerson(null);
  showReport();
}

function setLastPerson(past: PastMatch | null) {
  lastPerson = past;
  reportLast.hidden = !canReport(past);
  $('lobby-note').textContent = '';
  clearTimeout(hideReportLast);
  if (past) hideReportLast = window.setTimeout(() => setLastPerson(null), untilTooLate(past));
}

/** Hangs up and stays here, out of the queue, until the person presses Start. */
function pause() {
  if (!session) return;
  clearTimeout(rematch);
  setPaused(true);
  session.pause();
  clearStranger();
  setStatus('paused');
  showReport();
}

function setPaused(value: boolean) {
  paused = value;
  room.classList.toggle('paused', value);
  $('stop').hidden = value;
  $('leave').hidden = !value;
  const label = $('next-label');
  label.dataset.t = value ? 'resume' : 'next';
  label.textContent = t(label.dataset.t as Text);
}

function showReport() {
  reportButton.disabled = !session?.current && !session?.previous;
}

/** Back to the front page. */
function leave(message = '') {
  if (reportDialog.open) reportDialog.close('cancel');
  clearTimeout(rematch);
  veil.reset();
  if (session) {
    if (!session.close()) message ||= t('reportFailed');
    setLastPerson(session.previous);
  }
  session = null;
  media?.getTracks().forEach((track) => track.stop());
  media = null;
  local.srcObject = remote.srcObject = null;
  myOrigin = null;
  showReport();
  showTags();
  backdrop.clear();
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
  if (who !== 'system') li.dataset.who = t(who === 'me' ? 'you' : 'stranger');
  li.textContent = text;
  log.append(li);
  while (log.childElementCount > 200) log.firstElementChild!.remove();
  log.scrollTop = log.scrollHeight;
}

function clearStranger() {
  veil.reset();
  remote.srcObject = null;
  strangerOrigin = null;
  showTags();
  backdrop.empty();
}

function showTags() {
  tag.hidden = !strangerOrigin;
  if (strangerOrigin) tag.replaceChildren(...originLabel(lang, strangerOrigin));
  // People should know what the other person is told about them.
  myTag.replaceChildren(t('you'), ...(myOrigin ? originLabel(lang, myOrigin) : []));
}

function next() {
  if (!session) return;
  clearTimeout(rematch);
  setPaused(false);
  setStatus('searching');
  clearStranger();
  session.next();
  showReport();
}

/** Tries again for a few seconds, as a camera that has just started shows nothing at first. */
function sendPreview(triesLeft = 20) {
  clearTimeout(previewRetry);
  const pixels = takePreview(local);
  // Session drops this if there is no match by then.
  if (pixels) session?.preview(pixels);
  else if (triesLeft) previewRetry = window.setTimeout(sendPreview, 200, triesLeft - 1);
}

const bannedText = (until: number) =>
  `${t('banned')} ${new Date(until).toLocaleString(lang === 'en' ? 'en-GB' : 'fr-FR')}.`;

const events = {
  online(count: number) {
    $('online').textContent = String(count);
    $('online').parentElement!.hidden = count === 0;
  },
  origin(from: Origin | null) {
    myOrigin = from;
    showTags();
  },
  searching() {
    clearStranger();
    setStatus('searching');
  },
  matched(info: Matched) {
    log.replaceChildren();
    showReport();
    setStatus('connecting');
    strangerOrigin = info.from ?? null;
    showTags();
    sendPreview();
    if (info.interests.length) {
      const names = info.interests.map((i) => INTEREST_NAMES[lang][i]).join(', ');
      say(`${t('bothLike')}: ${names}`, 'system');
    }
  },
  preview(pixels: string) {
    // Too late to be useful once their real video plays.
    if (remote.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) backdrop.person(pixels);
  },
  stream(stream: MediaStream) {
    remote.srcObject = stream;
  },
  connected() {
    statusLine.textContent = '';
    veil.watch();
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
    if (!paused) setStatus('offline');
  },
  notice(kind: 'reported' | 'report-failed' | 'too-fast' | 'too-many-connections') {
    if (kind === 'too-many-connections') return leave(t('tooMany'));
    if (kind === 'reported') return say(t('reported'), 'system');
    if (kind === 'report-failed') return say(t('reportFailed'), 'system');
    say(t('tooFast'), 'system');
    if (!session?.current && !paused) {
      clearTimeout(rematch);
      rematch = window.setTimeout(next, REMATCH_DELAY_MS * 2);
    }
  },
  banned(until: number) {
    leave(bannedText(until));
  },
};

// Wiring

uiLang.addEventListener('change', () => setLang(uiLang.value as Lang));
joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void start();
});
$('stop').addEventListener('click', pause);
$('leave').addEventListener('click', () => leave());
remote.addEventListener('loadeddata', () => backdrop.clear());
$('next').addEventListener('click', next);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.isComposing && session && !document.querySelector('dialog[open]'))
    next();
});
const chatForm = $<HTMLFormElement>('chat-form');
chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatText.value.trim();
  if (!text || !session?.chat(text)) return;
  say(text, 'me');
  pulse(chatForm.querySelector('button')!);
  chatText.value = '';
});
for (const button of document.querySelectorAll<HTMLElement>('[data-open]')) {
  button.addEventListener('click', () =>
    openFrom($<HTMLDialogElement>(button.dataset.open!), button),
  );
}

/** Who the form is about is fixed when it opens, because people come and go meanwhile. */
let reportable: Record<'current' | 'previous', Target | null> = { current: null, previous: null };

function openReport(button: Element, current: Target | null, previous: Target | null) {
  reportable = { current, previous };
  if (!current && !previous) return;
  reportDialog.returnValue = 'cancel';
  reportDialog.querySelector('form')!.reset();
  // With two possible people, make the choice explicit: a guess could hit the wrong one.
  const who = $<HTMLFieldSetElement>('who');
  who.hidden = who.disabled = !(current && previous);
  openFrom(reportDialog, button);
}
reportButton.addEventListener('click', () => {
  if (!session) return;
  const { current, previous } = session;
  openReport(
    reportButton,
    current ? { match: current } : null,
    previous && { match: previous.match },
  );
});
reportLast.addEventListener('click', () => {
  if (canReport(lastPerson)) openReport(reportLast, null, { match: lastPerson.match });
});
// Blocking needs no reason, so it skips the form's own check, but it does need a person.
$('block').addEventListener('click', (e) => {
  const who = $<HTMLFieldSetElement>('who');
  if (who.disabled || who.querySelector(':checked')) return;
  e.preventDefault();
  who.querySelector('input')!.reportValidity();
});
reportDialog.addEventListener('close', () => {
  const action = reportDialog.returnValue;
  const picked = reportDialog.querySelector<HTMLInputElement>('[name=who]:checked')?.value;
  const target =
    reportable.current && reportable.previous
      ? reportable[picked as 'current' | 'previous']
      : (reportable.current ?? reportable.previous);
  if (target && (action === 'report' || action === 'block')) {
    const reason = reportDialog.querySelector<HTMLInputElement>('[name=reason]:checked')?.value;
    const details = $<HTMLTextAreaElement>('details').value.trim();
    const why = { reason: reason as ReportReason, ...(details ? { details } : {}) };
    let message: Accusation;
    if ('match' in target) {
      message = action === 'block' ? { t: 'block', ...target } : { t: 'report', ...target, ...why };
    } else {
      message =
        action === 'block'
          ? { t: 'space-block', ...target }
          : { t: 'space-report', ...target, ...why };
    }
    if (session) session.accuse(message);
    else if (!spaces.accuse(message)) void accuseFromLobby(message);
  }
  // Carry on if that ended the chat, or if they left while the form was open.
  if (session && !session.current && !paused) next();
  showReport();
});

async function accuseFromLobby(message: Accusation) {
  const past = lastPerson;
  if ('match' in message) setLastPerson(null);
  const sent = await accuseOnce(readProfile(), message);
  if (sent && 'member' in message) spaces.forget(message.member);
  if (session) return;
  if (!sent && 'match' in message) setLastPerson(past);
  $('lobby-note').textContent = t(sent ? 'reported' : 'reportFailed');
}

restore();
veil.reset();
birthday.max = new Date().toISOString().slice(0, 10);
void fetch('/api/stats')
  .then((r) => r.json())
  .then((s: { online: number; spaces: boolean; country: string | null }) => {
    events.online(s.online);
    $('modes').hidden = !s.spaces;
    country = s.country;
    if (country && country !== 'MU') {
      $('where').dataset.t = 'abroadHint';
      $('where').textContent = t('abroadHint');
    }
  })
  .catch(() => undefined);
