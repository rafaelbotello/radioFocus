// The console strip: one line of text under the video, the substation drop-up,
// and keyboard controls.

import type { Station } from './core/stations';
import type { Phase } from './core/pomodoro';
import type { PlayerStatus } from './player';
import { playSfx } from './sfx';

export interface ViewState {
  stations: Station[];
  stationIndex: number;
  /** The current station is the user's custom one (add / remove / backup). */
  editable: boolean;
  /** Current station's substation list ("all" first), empty for a plain station. */
  subList: string[];
  subIndex: number;
  status: PlayerStatus;
  volume: number;
  muted: boolean;
  /** Looping the current video. */
  loop: boolean;
  phase: Phase;
  timeLeft: string;
  font: string;
  message: string;
}

export interface Commands {
  start: () => void;
  station: (delta: number) => void;
  goto: (index: number) => void;
  sub: (delta: number) => void;
  gotoSub: (pos: number) => void;
  pause: () => void;
  next: () => void;
  back: () => void;
  restart: () => void;
  loop: () => void;
  volume: (delta: number) => void;
  mute: () => void;
  dim: () => void;
  pomodoro: () => void;
  font: () => void;
  fullscreen: () => void;
  /** A code typed after ">". Resolves to a message to show if it did something, else null. */
  code: (text: string) => Promise<{ message: string; waitMs: number } | null>;
  // Custom station:
  /** Add a pasted link / ID to the selected substation. Resolves to a message. */
  addVideo: (text: string) => Promise<string>;
  /** Create (and select) a substation. Returns its name, or null if the name was empty. */
  addSub: (name: string) => string | null;
  /** Title (or ID) of the custom video playing now, or null. */
  currentLabel: () => string | null;
  removeCurrent: () => void;
  removeSub: (pos: number) => void;
  exportCustom: () => string;
  /** Pick a file and merge it in. Null if the picker was cancelled. */
  importCustom: () => Promise<{ ok: boolean; message: string } | null>;
  gotoCustom: () => void;
}

type PromptMode = 'code' | 'add-kind' | 'add-video' | 'add-sub' | 'backup';

/** Extra entries at the bottom of the custom station's drop-up. */
const ACTIONS = ['+ add', 'backup'];
/** Resting on an action (arrow keys or mouse) this long opens it. Keep in sync with styles.css. */
const DWELL_MS = 1200;

const STATUS_ICON: Record<PlayerStatus, string> = {
  idle: '·',
  tuning: '~',
  playing: '▶',
  paused: '❚❚',
};

const CONTROLS: [key: string, action: string][] = [
  ['← →', 'change station'],
  ['↑ ↓', 'substation'],
  ['space', 'pause / resume'],
  ['b n', 'back / next'],
  ['r', 'restart'],
  ['L', 'loop'],
  ['− +', 'volume'],
  ['m', 'mute'],
  ['d', 'dimmer'],
  ['p', 'focus timer'],
  ['t', 'change font'],
  ['f', 'fullscreen'],
  ['a x', 'add / remove (custom)'],
  ['hold ?', 'controls'],
  ['click ?', 'pin it · esc closes'],
];

/** How long the substation menu stays up after the last key press. */
const MENU_IDLE_MS = 2000;

export class Console {
  private started = false;
  private strip: HTMLElement;
  private menu: HTMLElement;
  private last: ViewState | null = null;
  private menuOpen = false;
  private menuHover = false;
  private menuTimer: ReturnType<typeof setTimeout> | undefined;
  private menuKey = '';
  /** The bottom-bar prompt: ">" codes and the custom station's add / backup steps. */
  private prompt: { mode: PromptMode; text: string } | null = null;
  /** Highlighted entry in the custom drop-up's actions (+ add, backup), or null. */
  private actionIndex: number | null = null;
  /** A remove waiting for its second "x". */
  private pendingRemove: { id: string; run: () => void } | null = null;
  private removeTimer: ReturnType<typeof setTimeout> | undefined;
  private dwellTimer: ReturnType<typeof setTimeout> | undefined;
  /** Station / list entry under the mouse (for the hover sound). */
  private hovered: HTMLElement | null = null;
  /** Result line shown in the prompt's spot for a moment after a code. */
  private note = '';
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private promptEl = document.getElementById('prompt')!;

  constructor(
    private root: HTMLElement,
    private splash: HTMLElement,
    private cmd: Commands,
  ) {
    this.strip = root.querySelector<HTMLElement>('#strip')!;
    this.menu = root.querySelector<HTMLElement>('#subs')!;
    root.querySelector<HTMLElement>('#help')!.innerHTML = CONTROLS.map(
      ([key, action]) => `<span><kbd>${key}</kbd>${action}</span>`,
    ).join('');

    // Clicking "?" pins the list open (useful on touch screens, where there's no hover).
    const helpBtn = root.querySelector<HTMLElement>('#help-btn')!;
    helpBtn.addEventListener('click', () => {
      this.toggleHelp();
      helpBtn.blur(); // don't leave focus on the button, or it would keep the list open
    });

    window.addEventListener('keydown', (e) => this.onKey(e));
    // Pasting a link (ctrl+v / right-click paste) into the add prompt.
    window.addEventListener('paste', (e) => {
      const p = this.prompt;
      if (!p || (p.mode !== 'add-video' && p.mode !== 'add-sub')) return;
      e.preventDefault();
      const text = (e.clipboardData?.getData('text') ?? '').replace(/\s+/g, ' ').trim();
      p.text = (p.text + text).slice(0, p.mode === 'add-video' ? 200 : 32);
      this.rerender();
    });
    // Holding ? shows the controls; letting go (of ? or Shift) hides them.
    window.addEventListener('keyup', (e) => {
      if (e.key === '?' || e.key === '/' || e.key === 'Shift') this.holdHelp(false);
    });
    window.addEventListener('blur', () => this.holdHelp(false));
    // Clicking the video moves keyboard focus into YouTube's iframe, which would
    // swallow our keys. Hand focus straight back to the page.
    window.addEventListener('blur', () => {
      setTimeout(() => {
        const active = document.activeElement;
        if (active instanceof HTMLIFrameElement) {
          active.blur();
          window.focus();
        }
      }, 0);
    });
    splash.parentElement!.addEventListener('click', () => {
      if (this.started) cmd.pause();
      else this.begin();
    });

    root.addEventListener('click', (e) => {
      const el = e.target as HTMLElement;
      const action = el.closest<HTMLElement>('[data-action]');
      if (action) {
        this.begin();
        this.runAction(Number(action.dataset.action));
        return;
      }
      const sub = el.closest<HTMLElement>('[data-sub]');
      if (sub || el.closest('[data-station]')) playSfx('select');
      if (sub) {
        this.actionIndex = null;
        cmd.gotoSub(Number(sub.dataset.sub));
        this.begin();
        this.showMenu();
        return;
      }
      const station = el.closest<HTMLElement>('[data-station]');
      if (station) {
        const i = Number(station.dataset.station);
        const same = i === this.last?.stationIndex;
        // Pick the station first so the very first tune uses it.
        cmd.goto(i);
        this.begin();
        if (same && this.menuOpen) this.hideMenu();
        else this.syncMenuToStation();
      }
    });

    // Hovering the current station (or the menu itself) keeps the menu up.
    root.addEventListener('mouseover', (e) => {
      const el = e.target as HTMLElement;
      // The cursor sound on hovering a new station or list entry.
      const item = el.closest<HTMLElement>('.station, .sub-item');
      if (item && item !== this.hovered) playSfx('move');
      this.hovered = item;
      // Hovering an action highlights it and opens it after a moment.
      const action = el.closest<HTMLElement>('[data-action]');
      const i = action ? Number(action.dataset.action) : null;
      if (i !== null && i !== this.actionIndex) {
        this.actionIndex = i;
        this.startDwell();
        this.rerender();
      } else if (i === null && this.actionIndex !== null && el.closest('#subs')) {
        // Moved onto a substation: back to the normal selection.
        this.actionIndex = null;
        this.startDwell();
        this.rerender();
      }
      const over = !!el.closest('#subs, .station.on.has-subs');
      if (over === this.menuHover) return;
      this.menuHover = over;
      if (over) this.showMenu();
      else this.scheduleHide(600);
    });
    root.addEventListener('mouseleave', () => {
      this.menuHover = false;
      if (this.menuOpen) this.scheduleHide(600);
    });
  }

  render(s: ViewState): void {
    this.last = s;
    const dial = s.stations
      .map((st, i) => {
        const on = i === s.stationIndex;
        const subs = st.substations.length > 0 || !!st.editable;
        const sub = on && subs ? ` <span class="sub">› ${escapeHtml(s.subList[s.subIndex])}</span>` : '';
        return (
          `<button class="station${on ? ' on' : ''}${subs ? ' has-subs' : ''}" data-station="${i}">` +
          `${on ? '◉' : '○'} ${escapeHtml(st.name)}${sub}</button>`
        );
      })
      .join('');
    const pomo =
      s.phase === 'idle' ? '<span class="dim">p focus</span>' : `${s.phase} ${s.timeLeft}`;
    this.renderPrompt();
    this.strip.innerHTML =
      `<nav class="dial">${dial}</nav>` +
      `<span class="readout">` +
      `<span class="status">${STATUS_ICON[s.status]}</span>` +
      (s.loop ? `<span class="loop" title="looping">L</span>` : '') +
      `<span${s.muted ? ' class="dim"' : ''}>${s.muted ? 'muted' : `vol ${s.volume}`}</span>` +
      `<span class="${s.phase === 'idle' ? '' : 'pomo-' + s.phase}">${pomo}</span>` +
      `<span class="dim">${escapeHtml(s.message || s.font)}</span>` +
      `</span>`;
    this.renderMenu(s);
  }

  // --- substation drop-up -------------------------------------------------------

  private renderMenu(s: ViewState): void {
    if (s.subList.length === 0) {
      this.menuOpen = false;
      this.menu.classList.remove('open');
      this.menuKey = '';
      return;
    }
    // Only rebuild when the list or selection changed (render runs several times a second).
    const actions = s.editable ? ACTIONS : [];
    if (this.actionIndex !== null && !s.editable) this.actionIndex = null;
    const key = `${s.stationIndex}|${s.subIndex}|${this.actionIndex}|${s.subList.join(',')}`;
    if (key !== this.menuKey) {
      this.menuKey = key;
      const onAction = this.actionIndex !== null;
      this.menu.innerHTML =
        s.subList
          .map(
            (name, i) =>
              `<button class="sub-item${i === s.subIndex ? ' on' : ''}" data-sub="${i}">` +
              `<span class="mark">${i === s.subIndex && !onAction ? '▸' : ''}</span> ${escapeHtml(name)}</button>`,
          )
          .join('') +
        actions
          .map(
            (name, i) =>
              `<button class="sub-item action${i === this.actionIndex ? ' on' : ''}" data-action="${i}">` +
              `<span class="mark">${i === this.actionIndex ? '▸' : ''}</span> ${escapeHtml(name)}</button>`,
          )
          .join('');
      // Keep the highlighted entry visible when the list is taller than the space above.
      const marked = onAction
        ? this.menu.querySelector('.sub-item.action.on')
        : this.menu.querySelector('.sub-item.on');
      marked?.scrollIntoView({ block: 'nearest' });
    }
    // Anchor the menu above the current station's name.
    const btn = this.strip.querySelector<HTMLElement>('.station.on');
    if (btn) {
      const box = this.root.getBoundingClientRect();
      const at = btn.getBoundingClientRect();
      this.menu.style.left = `${at.left - box.left}px`;
      this.menu.style.bottom = `${box.bottom - at.top + 8}px`;
    }
    this.menu.classList.toggle('open', this.menuOpen);
  }

  private showMenu(): void {
    if (!this.last || this.last.subList.length === 0) return;
    this.menuOpen = true;
    this.menu.classList.add('open');
    clearTimeout(this.menuTimer);
    if (!this.menuHover) this.scheduleHide(MENU_IDLE_MS);
  }

  private hideMenu(): void {
    clearTimeout(this.menuTimer);
    this.menuOpen = false;
    this.menu.classList.remove('open');
    if (this.actionIndex !== null) {
      this.actionIndex = null;
      this.startDwell();
      this.rerender();
    }
  }

  /** (Re)start the timer that opens the highlighted action; cancels it when none is. */
  private startDwell(): void {
    clearTimeout(this.dwellTimer);
    const i = this.actionIndex;
    if (i === null) return;
    this.dwellTimer = setTimeout(() => {
      if (this.actionIndex === i && this.menuOpen) this.runAction(i);
    }, DWELL_MS);
  }

  /** ↑/↓ in the drop-up: past the last substation of the custom station, into its actions. */
  private moveMenu(delta: number): void {
    const s = this.last;
    if (!s) return;
    if (s.subList.length > 0) playSfx('move');
    const lastSub = s.subList.length - 1;
    if (this.actionIndex !== null) {
      const next = this.actionIndex + delta;
      this.actionIndex = next < 0 ? null : Math.min(next, ACTIONS.length - 1);
      this.startDwell();
      this.rerender();
    } else if (delta > 0 && s.editable && s.subIndex >= lastSub && this.menuOpen) {
      this.actionIndex = 0;
      this.startDwell();
      this.rerender();
    } else {
      this.cmd.sub(delta);
    }
    this.showMenu();
  }

  /** Enter / click on "+ add" (0) or "backup" (1). */
  private runAction(i: number): void {
    clearTimeout(this.dwellTimer);
    playSfx('select');
    this.actionIndex = null;
    this.hideMenu();
    this.openPrompt(i === 0 ? 'add-kind' : 'backup');
  }

  private scheduleHide(ms: number): void {
    clearTimeout(this.menuTimer);
    this.menuTimer = setTimeout(() => {
      if (!this.menuHover) this.hideMenu();
    }, ms);
  }

  /** After a station change: pop the menu up if the new station has substations. */
  private syncMenuToStation(): void {
    if (this.last && this.last.subList.length > 0) this.showMenu();
    else this.hideMenu();
  }

  // --- keys -----------------------------------------------------------------------

  /** Pin / unpin the controls list (clicking "?", Esc to close). */
  private toggleHelp(open?: boolean): void {
    this.root.classList.toggle('help-open', open);
  }

  /** Show the controls list only while the ? key is held. */
  private holdHelp(held: boolean): void {
    this.root.classList.toggle('help-held', held);
  }

  private begin(): void {
    if (this.started) return;
    this.started = true;
    this.splash.hidden = true;
    this.cmd.start();
  }

  // --- ">" prompt ---------------------------------------------------------------

  private rerender(): void {
    if (this.last) this.render(this.last);
    else this.renderPrompt();
  }

  /** The prompt / result line, centred just above the strip. */
  private renderPrompt(): void {
    const p = this.prompt;
    const caret = '<span class="caret">_</span>';
    const input = (text: string, placeholder: string) =>
      text
        ? `&gt; ${escapeHtml(text.length > 40 ? '…' + text.slice(-39) : text)}${caret}`
        : `&gt; <span class="hint">${placeholder}</span>${caret}`;
    const choice = (label: string, options: string[]) =>
      `${label}: ` +
      options.map((o) => `<span class="key">[${o[0]}]</span>${escapeHtml(o.slice(1))}`).join('  ');
    const body = !p
      ? ''
      : p.mode === 'code'
        ? `&gt; ${escapeHtml(p.text)}${caret}`
        : p.mode === 'add-kind'
          ? choice('add', ['video', 'substation'])
          : p.mode === 'backup'
            ? choice('backup', ['export', 'import'])
            : p.mode === 'add-video'
              ? input(p.text, 'paste link')
              : input(p.text, 'substation name');
    const note = this.note.length > 56 ? this.note.slice(0, 55) + '…' : this.note;
    const html = p
      ? `<span class="prompt">${body}</span>`
      : note
        ? `<span class="prompt note">${escapeHtml(note)}</span>`
        : '';
    if (this.promptEl.innerHTML !== html) this.promptEl.innerHTML = html;
    this.promptEl.classList.toggle('open', html !== '');
    if (html) this.placePrompt();
  }

  /**
   * Centre the prompt in the bar. If that would cover a station name or the
   * readout (narrow window, long label), nudge it into the gap between them.
   */
  private placePrompt(): void {
    const row = this.promptEl.parentElement!.getBoundingClientRect();
    const dial = this.strip.querySelector('.dial')?.getBoundingClientRect();
    const readout = this.strip.querySelector('.readout')?.getBoundingClientRect();
    const half = this.promptEl.offsetWidth / 2;
    let center = row.width / 2;
    if (dial && readout && Math.abs(dial.top - readout.top) < 10) {
      const minC = dial.right - row.left + 12 + half;
      const maxC = readout.left - row.left - 12 - half;
      if (minC <= maxC) center = Math.min(Math.max(center, minC), maxC);
    }
    this.promptEl.style.left = `${center}px`;
  }

  private showNote(text: string, ms = 2200): void {
    this.note = text;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => {
      this.note = '';
      this.rerender();
    }, ms);
    this.rerender();
  }

  private openPrompt(mode: PromptMode): void {
    this.prompt = { mode, text: '' };
    this.rerender();
  }

  private onPromptKey(e: KeyboardEvent): void {
    const p = this.prompt!;
    // Let ctrl/cmd shortcuts through, so ctrl+v pastes (see the paste listener).
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const key = e.key.toLowerCase();
    if (e.key === 'Escape') {
      this.prompt = null;
      playSfx('back');
    } else if (p.mode === 'add-kind') {
      if (key === 'v' || key === 's') {
        p.mode = key === 'v' ? 'add-video' : 'add-sub';
        playSfx('select');
      }
    } else if (p.mode === 'backup') {
      if (key === 'e') {
        this.prompt = null;
        playSfx('select');
        this.showNote(this.cmd.exportCustom());
        return;
      }
      if (key === 'i') {
        this.prompt = null;
        playSfx('select');
        void this.importFile();
      }
    } else if (e.key === 'Backspace') {
      p.text = p.text.slice(0, -1);
      playSfx('type');
    } else if (e.key === 'Enter') {
      this.prompt = null;
      // A code's sound (theme on / off, or denied) is played once its result is known.
      if (p.mode === 'code') void this.submitCode(p.text);
      else if (p.mode === 'add-video') void this.submitVideo(p.text);
      else this.submitSub(p.text);
      if (p.mode !== 'code') playSfx('select');
      return;
    } else if (e.key.length === 1) {
      const ok =
        p.mode === 'code'
          ? /[\w\- ]/.test(e.key) && p.text.length < 24
          : p.text.length < (p.mode === 'add-video' ? 200 : 32);
      if (ok) {
        p.text += e.key;
        playSfx('type');
      }
    }
    this.rerender();
  }

  /** Enter on a pasted link: check it with YouTube, add it, say how it went. */
  private async submitVideo(text: string): Promise<void> {
    if (!text.trim()) {
      this.rerender();
      return;
    }
    this.showNote('checking…', 10_000);
    this.showNote(await this.cmd.addVideo(text), 3000);
  }

  /** Enter on a substation name: create it, then ask for its first link straight away. */
  private submitSub(text: string): void {
    const name = this.cmd.addSub(text);
    if (!name) {
      this.rerender();
      return;
    }
    this.showMenu();
    this.openPrompt('add-video');
  }

  private async importFile(): Promise<{ ok: boolean; message: string } | null> {
    const result = await this.cmd.importCustom();
    if (result) this.showNote(result.message, 3000);
    return result;
  }

  /** "x" on the custom station: a substation picked in the open drop-up, else the playing video. */
  private remove(): void {
    const s = this.last;
    if (!s) return;
    const short = (t: string) => (t.length > 28 ? t.slice(0, 27) + '…' : t);
    let target: { id: string; label: string; run: () => void };
    if (this.menuOpen && this.actionIndex === null && s.subIndex > 0) {
      const pos = s.subIndex;
      const name = s.subList[pos];
      target = {
        id: `sub:${name}`,
        label: `remove substation "${short(name)}"? x again`,
        run: () => this.cmd.removeSub(pos),
      };
      this.showMenu(); // keep the list up for the second x
    } else {
      const label = this.cmd.currentLabel();
      if (!label) {
        this.showNote('nothing to remove');
        return;
      }
      target = {
        id: `video:${label}`,
        label: `remove "${short(label)}"? x again`,
        run: () => this.cmd.removeCurrent(),
      };
    }
    clearTimeout(this.removeTimer);
    if (this.pendingRemove?.id === target.id) {
      this.pendingRemove = null;
      target.run();
      this.showNote('removed');
      return;
    }
    this.pendingRemove = target;
    this.removeTimer = setTimeout(() => (this.pendingRemove = null), 3000);
    this.showNote(target.label, 3000);
  }

  /** Enter pressed in the prompt: run the code (or say it was wrong) and close the prompt. */
  private async submitCode(text: string): Promise<void> {
    this.prompt = null;
    if (!text.trim()) {
      this.rerender();
      return;
    }
    const result = await this.cmd.code(text);
    if (result) {
      this.showNote(result.message, Math.max(2200, result.waitMs + 600));
      // A code typed before tuning in also starts the radio, once the theme's
      // load-in sound has finished.
      setTimeout(() => this.begin(), result.waitMs);
    } else {
      playSfx('back');
      this.showNote('ENTRY DENIED');
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (this.prompt !== null) {
      this.onPromptKey(e);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '>') {
      e.preventDefault();
      this.openPrompt('code');
      return;
    }
    // The help keys work even before the radio has started.
    if (e.key === '?') {
      this.holdHelp(true);
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      if (this.menuOpen || this.root.classList.contains('help-open')) playSfx('back');
      this.toggleHelp(false);
      this.hideMenu();
      e.preventDefault();
      return;
    }
    // On the splash, "i" imports a custom station and tunes straight to it.
    if (!this.started && (e.key === 'i' || e.key === 'I')) {
      e.preventDefault();
      void this.importFile().then((result) => {
        if (!result?.ok) return; // cancelled or a bad file: stay on the splash
        this.cmd.gotoCustom();
        this.begin();
      });
      return;
    }
    // The first key press only tunes in (browsers need a gesture before audio).
    if (!this.started) {
      this.begin();
      e.preventDefault();
      return;
    }
    const handled = (() => {
      switch (e.key) {
        case 'ArrowLeft': playSfx('move'); this.cmd.station(-1); this.syncMenuToStation(); return true;
        case 'ArrowRight': playSfx('move'); this.cmd.station(1); this.syncMenuToStation(); return true;
        case 'ArrowUp': this.moveMenu(-1); return true;
        case 'ArrowDown': this.moveMenu(1); return true;
        case 'Enter':
          if (this.actionIndex === null) return false;
          this.runAction(this.actionIndex);
          return true;
        case 'a':
          if (!this.last?.editable) return false;
          this.hideMenu();
          this.openPrompt('add-kind');
          return true;
        case 'x':
          if (!this.last?.editable) return false;
          this.remove();
          return true;
        case '-':
        case '_': this.cmd.volume(-5); return true;
        case '+':
        case '=': this.cmd.volume(5); return true;
        case 'm': this.cmd.mute(); return true;
        case 'd': this.cmd.dim(); return true;
        case ' ': this.cmd.pause(); return true;
        case 'n': this.cmd.next(); return true;
        case 'b': this.cmd.back(); return true;
        case 'r': this.cmd.restart(); return true;
        case 'l':
        case 'L': this.cmd.loop(); return true;
        case 'p': this.cmd.pomodoro(); return true;
        case 't': this.cmd.font(); return true;
        case 'f': this.cmd.fullscreen(); return true;
        default: return false;
      }
    })();
    if (handled) e.preventDefault();
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
