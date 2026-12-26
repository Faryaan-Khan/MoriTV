import type { LiveSummary, Member, Origin, Profile, SpaceEnd } from '../../shared/protocol.ts';
import { openCamera, ownCamera, useChosenSound } from './camera.ts';
import { deviceButton } from './devices.ts';
import { LANG_NAMES, type Text } from './i18n.ts';
import { REPORTABLE_FOR_MS, type Accusation, type Target } from './link.ts';
import { SpaceSession, type Joined } from './space.ts';
import { createVeil, prepareVideoCheck, type Veil } from './veil.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export type SpaceMode = 'group' | 'live';

/** What this view borrows from the rest of the page. */
export interface Page {
  t(key: Text): string;
  originName(from: Origin): string;
  originLabel(from: Origin): Node[];
  /** Opens the report form. The page passes what comes of it to `accuse`. */
  openReport(target: Target, button: Element): void;
  /** Asks for the camera and microphone on the page, if the browser does not allow them yet. */
  allowDevices(button: Element): Promise<boolean>;
  online(count: number): void;
  bannedText(until: number): string;
  /** Back to the front page, with an optional reason. */
  exit(message: string): void;
}

/** Someone who can still be reported after either side has left. */
interface PastMember {
  target: Target;
  name: string;
  leftAt: number;
}

interface Tile {
  root: HTMLElement;
  video: HTMLVideoElement;
  veil: Veil;
}

const GROUP_CAMERA = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { max: 24 } };
const LIVE_CAMERA = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { max: 30 } };
const REFRESH_LIST_MS = 5_000;
const PAST_SHOWN = 12;

const ENDED: Record<SpaceEnd | 'lost', Text | null> = {
  over: 'liveOver',
  left: null,
  removed: 'liveRemoved',
  full: 'spaceFull',
  unavailable: 'spaceDown',
  lost: 'spaceLost',
  elsewhere: 'spaceElsewhere',
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

/** Group rooms, the list of broadcasts, and the broadcast itself. */
export class SpaceView {
  #page: Page;
  #session: SpaceSession | null = null;
  #mode: SpaceMode = 'group';
  #media: MediaStream | null = null;
  #info: Joined | null = null;
  #members: Member[] = [];
  #tiles = new Map<string, Tile>();
  /** Names of everyone who appeared or wrote here, by member id. */
  #met = new Map<string, string>();
  #past = new Map<string, PastMember>();
  #refresh = 0;
  #status = $('space-status');
  #log = $<HTMLOListElement>('space-log');

  constructor(page: Page) {
    this.#page = page;
    $('space-leave').addEventListener('click', () => this.#leave());
    $('space-next').addEventListener('click', () => this.#joinGroup());
    $('lives-back').addEventListener('click', () => this.stop(''));
    $('go-live').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.#goLive();
    });
    $('space-chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('space-chat-text');
      const text = input.value.trim();
      if (!text || !this.#session?.chat(text)) return;
      this.#say(text, 'me');
      input.value = '';
    });
  }

  async start(mode: SpaceMode, profile: Profile): Promise<boolean> {
    this.#mode = mode;
    if (mode === 'group') {
      this.#media = await openCamera(GROUP_CAMERA);
      if (!this.#media) return false;
      this.#showSpace('joiningRoom');
    } else {
      this.#showLives();
    }
    void prepareVideoCheck();
    this.#session = new SpaceSession(profile, {
      ready: () => (mode === 'group' ? this.#joinGroup() : this.#showLives()),
      online: (count) => this.#page.online(count),
      offline: () => {
        this.#clear();
        this.#setStatus('offline');
        $('lives-status').textContent = this.#page.t('offline');
      },
      lives: (list) => this.#showList(list),
      joined: (info) => this.#joined(info),
      members: (members, viewers) => this.#setMembers(members, viewers),
      video: (id, stream) => this.#setVideo(id, stream),
      changingCamera(busy) {
        const buttons = '#tiles :is([data-t-label="cam"], .switch-camera)';
        for (const button of document.querySelectorAll<HTMLButtonElement>(buttons)) {
          button.disabled = busy;
        }
      },
      chat: (from, text) => {
        this.#met.set(from.id, from.name);
        this.#say(text, 'them', from);
      },
      ended: (why) => this.#ended(why),
      notice: (kind) => {
        if (kind === 'too-many-connections') return this.stop(this.#page.t('tooMany'));
        const keys = {
          reported: 'reported',
          'report-failed': 'reportFailed',
          'too-fast': 'tooFast',
        } as const;
        const text = this.#page.t(keys[kind]);
        // Reporting a broadcaster also ends the visit, so say it on the list of broadcasts too.
        this.#say(text, 'system');
        if (kind !== 'too-fast') $('lives-note').textContent = text;
        // Too fast can also mean that we never got a room to be in.
        if (kind === 'too-fast' && !this.#info) this.#fail(text);
      },
      banned: (until) => this.stop(this.#page.bannedText(until)),
    });
    return true;
  }

  /** Ends everything and goes back to the front page. */
  stop(message: string): void {
    if (this.#session?.close() === false) message ||= this.#page.t('reportFailed');
    this.#session = null;
    clearInterval(this.#refresh);
    this.#clear();
    this.#closeCamera();
    $('space').hidden = $('lives').hidden = true;
    this.#page.exit(message);
  }

  /** Redraws text that depends on the language. The page itself handles [data-t]. */
  translate(): void {
    $('space-chat-text').setAttribute('placeholder', this.#page.t('write'));
    $('space-chat-text').setAttribute('aria-label', this.#page.t('write'));
    if (this.#info) this.#showTitle(Number($('space-title').dataset.viewers));
    this.#session?.list();
  }

  /** Sends a report or block. Returns false if there is no connection to send it over. */
  accuse(message: Accusation): boolean {
    if (!this.#session) return false;
    if ('member' in message) this.forget(message.member);
    this.#session.accuse(message);
    return true;
  }

  /** Someone reported or blocked is dealt with, so do not offer them again. */
  forget(member: string): void {
    this.#met.delete(member);
    this.#past.delete(member);
    this.#showPast();
  }

  // Moving between places

  #joinGroup(): void {
    if (!this.#media) return;
    this.#clear();
    this.#showSpace('joiningRoom');
    this.#session?.group(this.#media);
  }

  async #goLive(): Promise<void> {
    const title = $<HTMLInputElement>('live-title').value.trim();
    if (!title) return;
    const session = this.#session;
    if (!(await this.#page.allowDevices($('live-title')))) return;
    const media = await openCamera(LIVE_CAMERA);
    if (!media) return void ($('lives-error').textContent = this.#page.t('noCamera'));
    if (!session || session !== this.#session) {
      return media.getTracks().forEach((track) => track.stop());
    }
    this.#closeCamera();
    this.#media = media;
    this.#clear();
    this.#showSpace('startingLive');
    session.goLive(title, media);
  }

  #watch(space: string): void {
    this.#clear();
    this.#showSpace('joiningLive');
    this.#session?.watch(space);
  }

  #leave(): void {
    if (this.#mode === 'group') return this.stop('');
    this.#session?.leave();
    this.#showLives();
  }

  #ended(why: SpaceEnd | 'lost'): void {
    const reason = ENDED[why];
    this.#fail(reason ? this.#page.t(reason) : '');
  }

  #fail(message: string): void {
    if (this.#mode === 'group') return this.stop(message);
    this.#showLives(message);
  }

  #showSpace(status: Text): void {
    clearInterval(this.#refresh);
    $('lives').hidden = true;
    $('space').hidden = false;
    $('space-next').hidden = this.#mode !== 'group';
    this.#log.replaceChildren();
    this.#setStatus(status);
  }

  #showLives(message = ''): void {
    this.#clear();
    this.#closeCamera();
    $('space').hidden = true;
    $('lives').hidden = false;
    $('lives-error').textContent = message;
    $('lives-note').textContent = '';
    clearInterval(this.#refresh);
    this.#refresh = window.setInterval(() => this.#session?.list(), REFRESH_LIST_MS);
    this.#session?.list();
  }

  #showList(list: LiveSummary[]): void {
    $('lives-status').textContent = list.length ? '' : this.#page.t('noLives');
    $('lives-list').replaceChildren(
      ...list.map((live) => {
        const button = element('button', '', live.title);
        button.type = 'button';
        const facts = [
          `${live.viewers} ${this.#page.t('viewers')}`,
          live.langs.map((l) => LANG_NAMES[l]).join(', '),
          ...(live.from ? [this.#page.originName(live.from)] : []),
        ];
        button.append(element('small', '', facts.join(', ')));
        button.addEventListener('click', () => this.#watch(live.id));
        const item = element('li');
        item.append(button);
        return item;
      }),
    );
  }

  // Inside a room or broadcast

  #joined(info: Joined): void {
    this.#info = info;
    this.#members = [];
    if (info.role !== 'viewer') this.#addOwnTile(info.me);
    $('space').classList.toggle('group', info.kind === 'group');
    $('space').classList.toggle('broadcasting', info.role === 'host');
    this.#setMembers(info.members, info.viewers);
  }

  #setMembers(members: Member[], viewers: number): void {
    const before = this.#members;
    this.#members = members;
    const joined = members.filter((m) => !before.some((b) => b.id === m.id));
    for (const m of before) {
      if (members.some((n) => n.id === m.id)) continue;
      this.#removeTile(m.id);
      // Someone we just blocked did not leave. We only stopped seeing each other.
      if (!this.#met.has(m.id)) continue;
      this.#leftBehind(m.id);
      this.#say(`${m.name} ${this.#page.t('leftRoom')}`, 'system', m);
    }
    for (const m of joined) {
      this.#met.set(m.id, m.name);
      this.#addTile(m);
      if (this.#info?.kind === 'group') {
        this.#say(`${m.name} ${this.#page.t('joinedRoom')}`, 'system');
      }
    }
    const alone = this.#info?.kind === 'group' && !members.length;
    this.#setStatus(alone ? 'alone' : null);
    this.#showTitle(viewers);
    this.#layout();
  }

  #setVideo(id: string, stream: MediaStream | null): void {
    const tile = this.#tiles.get(id);
    if (!tile) return;
    tile.veil.reset();
    tile.video.srcObject = stream;
    if (stream) tile.veil.watch();
  }

  #addTile(member: Member): void {
    const { root, video } = this.#frame(member, member.name);
    const reveal = element('button', 'reveal');
    reveal.type = 'button';
    reveal.hidden = true;
    const veil = createVeil(video, reveal, (label) => {
      reveal.dataset.t = label;
      reveal.textContent = this.#page.t(label);
    });
    veil.reset();
    const report = element('button', 'tile-report', this.#page.t('report'));
    report.type = 'button';
    report.dataset.t = 'report';
    report.setAttribute('aria-describedby', `name-${member.id}`);
    report.addEventListener('click', () => this.#report(member, report));
    root.append(reveal, report);
    this.#tiles.set(member.id, { root, video, veil });
  }

  #addOwnTile(me: Member): void {
    const { root, video } = this.#frame(me, `${me.name} (${this.#page.t('you')})`);
    video.muted = true;
    video.classList.add('mine');
    video.srcObject = this.#media;
    const devices = element('div', 'devices');
    for (const key of ['mic', 'cam'] as const) {
      const button = element('button');
      button.type = 'button';
      button.dataset.tLabel = key;
      button.title = this.#page.t(key);
      button.setAttribute('aria-label', button.title);
      deviceButton(
        button,
        key,
        () => this.#media,
        // It may have been switched while it was off.
        (track) => track.kind === 'video' && void this.#session?.replaceVideo(track),
      );
      devices.append(button);
    }
    root.append(devices);
    ownCamera({
      video,
      media: () => this.#media,
      t: this.#page.t,
      switched: (track) => void this.#session?.replaceVideo(track),
      lost: () => this.stop(this.#page.t('noCamera')),
    })();
  }

  #frame(member: Member, name: string) {
    const root = element('div', 'screen');
    const video = element('video');
    video.autoplay = video.playsInline = true;
    useChosenSound(video);
    const tag = element('span', 'tag');
    tag.append(element('span', '', name));
    if (member.from) tag.append(...this.#page.originLabel(member.from));
    tag.id = `name-${member.id}`;
    root.append(video, tag);
    $('tiles').append(root);
    return { root, video };
  }

  #removeTile(id: string): void {
    const tile = this.#tiles.get(id);
    if (!tile) return;
    tile.veil.reset();
    tile.video.srcObject = null;
    tile.root.remove();
    this.#tiles.delete(id);
  }

  #layout(): void {
    const count = $('tiles').childElementCount;
    $('tiles').style.setProperty('--columns', String(count > 4 ? 3 : count > 1 ? 2 : 1));
    $('tiles').style.setProperty('--columns-small', String(count > 2 ? 2 : 1));
  }

  #showTitle(viewers: number): void {
    const title = $('space-title');
    const info = this.#info;
    title.hidden = info?.kind !== 'live';
    title.dataset.viewers = String(viewers);
    title.querySelector('b')!.textContent = info?.title ?? '';
    title.querySelector('span')!.textContent =
      `${this.#page.t('onAir')}, ${viewers} ${this.#page.t('viewers')}`;
  }

  /** The person is named by id, so a report cannot land on whoever comes next. */
  #report(member: Member, button: Element): void {
    const space = this.#info?.space;
    if (!space) return;
    this.#page.openReport({ space, member: member.id }, button);
  }

  #leftBehind(id: string): void {
    const name = this.#met.get(id);
    if (!name || !this.#info) return;
    this.#met.delete(id);
    const target = { space: this.#info.space, member: id };
    this.#past.set(id, { target, name, leftAt: Date.now() });
    this.#showPast();
    setTimeout(() => this.#showPast(), REPORTABLE_FOR_MS + 1_000);
  }

  /** Lists people who can still be reported, on every screen of the page. */
  #showPast(): void {
    for (const [id, p] of this.#past) {
      if (Date.now() - p.leftAt > REPORTABLE_FOR_MS) this.#past.delete(id);
    }
    const recent = [...this.#past.values()].slice(-PAST_SHOWN).reverse();
    for (const box of document.querySelectorAll<HTMLElement>('.past')) {
      box.hidden = !recent.length;
      box.querySelector('div')!.replaceChildren(
        ...recent.map(({ target, name }) => {
          const button = element('button', '', name);
          button.type = 'button';
          button.addEventListener('click', () => this.#page.openReport(target, button));
          return button;
        }),
      );
    }
  }

  #say(text: string, who: 'me' | 'them' | 'system', from?: Member): void {
    const line = element('li', who);
    if (who === 'me') line.dataset.who = this.#page.t('you');
    if (from) {
      const name = element('button', 'who', who === 'system' ? text : from.name);
      name.type = 'button';
      name.title = this.#page.t('reportPerson');
      name.addEventListener('click', () => this.#report(from, name));
      line.append(name);
    }
    if (!from || who !== 'system') line.append(text);
    this.#log.append(line);
    while (this.#log.childElementCount > 200) this.#log.firstElementChild!.remove();
    this.#log.scrollTop = this.#log.scrollHeight;
  }

  #setStatus(key: Text | null): void {
    if (key) this.#status.dataset.t = key;
    else delete this.#status.dataset.t;
    this.#status.textContent = key ? this.#page.t(key) : '';
  }

  #clear(): void {
    for (const id of [...this.#met.keys()]) this.#leftBehind(id);
    this.#met.clear();
    for (const id of [...this.#tiles.keys()]) this.#removeTile(id);
    $('tiles').replaceChildren();
    $('space-title').hidden = true;
    this.#members = [];
    this.#info = null;
  }

  #closeCamera(): void {
    this.#media?.getTracks().forEach((track) => track.stop());
    this.#media = null;
  }
}
