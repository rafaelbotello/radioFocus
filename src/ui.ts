// The console strip: one line of text under the video, the substation drop-up,
// and keyboard controls.

import type { Station } from './core/stations';
import type { Phase } from './core/pomodoro';
import type { PlayerStatus } from './player';

export interface ViewState {
  stations: Station[];
  stationIndex: number;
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
  code: (text: string) => Promise<string | null>;
}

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
  /** Text typed after ">" (null when the prompt is closed). */
  private prompt: string | null = null;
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
      const sub = el.closest<HTMLElement>('[data-sub]');
      if (sub) {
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
        const subs = st.substations.length > 0;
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
    const key = `${s.stationIndex}|${s.subIndex}|${s.subList.join(',')}`;
    if (key !== this.menuKey) {
      this.menuKey = key;
      this.menu.innerHTML = s.subList
        .map(
          (name, i) =>
            `<button class="sub-item${i === s.subIndex ? ' on' : ''}" data-sub="${i}">` +
            `${i === s.subIndex ? '▸' : ' '} ${escapeHtml(name)}</button>`,
        )
        .join('');
      // Keep the selected entry visible when the list is taller than the space above.
      this.menu.querySelector('.sub-item.on')?.scrollIntoView({ block: 'nearest' });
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
    const html =
      this.prompt !== null
        ? `<span class="prompt">&gt; ${escapeHtml(this.prompt)}<span class="caret">_</span></span>`
        : this.note
          ? `<span class="prompt note">${escapeHtml(this.note)}</span>`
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

  private showNote(text: string): void {
    this.note = text;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => {
      this.note = '';
      this.rerender();
    }, 2200);
    this.rerender();
  }

  private onPromptKey(e: KeyboardEvent): void {
    e.preventDefault();
    const text = this.prompt ?? '';
    if (e.key === 'Escape') {
      this.prompt = null;
    } else if (e.key === 'Backspace') {
      this.prompt = text.slice(0, -1);
    } else if (e.key === 'Enter') {
      void this.submitCode(text);
      return;
    } else if (e.key.length === 1 && /[\w\- ]/.test(e.key) && text.length < 24) {
      this.prompt = text + e.key;
    }
    this.rerender();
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
      this.showNote(result);
      this.begin(); // a code typed before tuning in also starts the radio
    } else {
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
      this.prompt = '';
      e.preventDefault();
      this.rerender();
      return;
    }
    // The help keys work even before the radio has started.
    if (e.key === '?') {
      this.holdHelp(true);
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      this.toggleHelp(false);
      this.hideMenu();
      e.preventDefault();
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
        case 'ArrowLeft': this.cmd.station(-1); this.syncMenuToStation(); return true;
        case 'ArrowRight': this.cmd.station(1); this.syncMenuToStation(); return true;
        case 'ArrowUp': this.cmd.sub(-1); this.showMenu(); return true;
        case 'ArrowDown': this.cmd.sub(1); this.showMenu(); return true;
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
