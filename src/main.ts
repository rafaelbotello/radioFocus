import './styles.css';
import { parseStations, Radio, type Source } from './core/stations';
import { Pomodoro, formatTime } from './core/pomodoro';
import { Player, type PlayerStatus } from './player';
import { chime, unlockAudio } from './chime';
import { applyFont, nextFont } from './fonts';
import { applyTheme, bootFlicker, matchCode, THEMES, type Theme } from './themes';
import { parseYouTube } from './core/youtube';
import { hasSfx, loadSfx, playSfx, playSfxSequence, preloadSfx, setSfxMuted } from './sfx';
import * as custom from './custom';
import { Console, type ViewState } from './ui';

// --- persisted settings (per browser; failures are harmless) ---------------
const store = {
  get(key: string): string | null {
    try { return localStorage.getItem(`lofi.${key}`); } catch { return null; }
  },
  set(key: string, value: string | number): void {
    try { localStorage.setItem(`lofi.${key}`, String(value)); } catch { /* private mode */ }
  },
};

// ?focus=25&break=5 (minutes) overrides the timer, handy for testing.
const params = new URLSearchParams(location.search);
const minutes = (name: string, fallback: number) => {
  const v = Number(params.get(name));
  return (v > 0 ? v : fallback) * 60_000;
};

const STALL_MS = 20_000;

function readJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

async function boot(): Promise<void> {
  const screen = document.getElementById('player')!;
  const strip = document.getElementById('console')!;
  const splash = document.getElementById('splash')!;

  let font = applyFont(store.get('font') ?? 'mono');
  applyTheme(store.get('theme'));
  preloadSfx();

  // The user's own station (saved in this browser) always sits last on the dial.
  const mine = custom.loadCustom();
  let radio: Radio;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}stations.json`, { cache: 'no-cache' });
    const stations = parseStations(await res.json()).filter((s) => s.id !== custom.CUSTOM_ID);
    radio = new Radio([...stations, mine]);
  } catch (err) {
    splash.textContent = `could not load stations.json: ${(err as Error).message}`;
    return;
  }
  // Restore the last substation picked on each station, then the last station.
  radio.stations.forEach((st, i) => {
    if (st.substations.length === 0) return;
    radio.setStation(i);
    radio.setSub(store.get(`sub.${st.id}`) ?? 'all');
  });
  radio.setStation(store.get('station') ?? 0);
  radio.importRotation(readJson(store.get('rotation')));

  // Where each station/substation left off ("gaming/zelda" → video + time), so
  // switching away and coming back resumes the same video instead of a new one.
  const spots: Record<string, { source: Source; t: number }> = readJson(store.get('spots')) ?? {};
  /** Station/substation key of what's actually playing (lags behind the dial while it settles). */
  let playingKey: string | null = null;

  const saveSpot = () => {
    if (!playingKey || !player.source) return;
    spots[playingKey] = { source: player.source, t: player.currentTime() };
    store.set('spots', JSON.stringify(spots));
  };

  // Back/next history per station/substation: "b" steps back through what played
  // (resuming where you left each video), "n" steps forward again through anything
  // you went back past before picking something new.
  type Spot = { source: Source; t: number };
  const history = new Map<string, { back: Spot[]; fwd: Spot[] }>();
  const hist = (key: string) => {
    let h = history.get(key);
    if (!h) history.set(key, (h = { back: [], fwd: [] }));
    return h;
  };
  /** The video playing now, as a history entry (only if it belongs to the dial's station). */
  const here = (t?: number): Spot | null =>
    player.source && playingKey === radio.key
      ? { source: player.source, t: t ?? player.currentTime() }
      : null;

  /** Loop the current video instead of moving on when it ends ("l"). */
  let loop = false;

  const pomodoro = new Pomodoro({ focusMs: minutes('focus', 25), breakMs: minutes('break', 5) });

  let status: PlayerStatus = 'idle';
  let message = '';
  let messageTimer: ReturnType<typeof setTimeout> | undefined;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;

  const flash = (text: string) => {
    message = text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { message = ''; render(); }, 2500);
    render();
  };

  // Hiding the video (black screen) while a theme tunes in. See .screen.blank in styles.css.
  let blanked = false;
  let unblankOnPlay = false;
  let blankTimer: ReturnType<typeof setTimeout> | undefined;
  const blankScreen = (on: boolean) => {
    blanked = on;
    unblankOnPlay = false;
    clearTimeout(blankTimer);
    // Never stay black for long if the video doesn't start (offline, blocked).
    if (on) blankTimer = setTimeout(() => blankScreen(false), 12_000);
    else hideIntro();
    document.querySelector('.screen')?.classList.toggle('blank', on);
  };

  // A theme's boot animation (Theme.intro), drawn over the screen with its load-in
  // sound and held on its last frame until the video plays (it leaves with the
  // blank screen).
  const introFiles = new Map<string, Promise<Blob | null>>();
  let introImg: HTMLImageElement | null = null;
  const loadIntro = (url: string) => {
    let p = introFiles.get(url);
    if (!p) {
      p = fetch(url)
        .then((res) => (res.ok ? res.blob() : null))
        .catch(() => null);
      introFiles.set(url, p);
    }
    return p;
  };
  // Fetch the saved theme's animation now, so tuning in doesn't wait for it.
  const savedIntro = THEMES.find((t) => t.id === document.documentElement.dataset.theme)?.intro;
  if (savedIntro) void loadIntro(savedIntro.src);
  /**
   * Show a theme's boot animation and play its load-in sound lined up with it.
   * Resolves to how long until both are over (ms), or null if the animation
   * couldn't be loaded (nothing was played).
   */
  async function playIntro(theme: Theme): Promise<number | null> {
    const intro = theme.intro!;
    const [blob] = await Promise.all([loadIntro(intro.src), loadSfx(['start'], theme.id)]);
    if (!blob) return null;
    const img = new Image();
    img.className = 'screen-intro';
    img.alt = '';
    // A fresh object URL each time, so the animation starts from its first frame.
    img.src = URL.createObjectURL(blob);
    await img.decode().catch(() => {});
    hideIntro();
    introImg = img;
    document.querySelector('.screen')?.append(img);
    // The animation's clock starts with the frame that first paints it.
    const shownAt = await new Promise<number>((done) => requestAnimationFrame(done));
    const soundMs = await playSfxSequence(['start'], theme.id, shownAt + intro.soundAt * 1000);
    return Math.max(soundMs, shownAt + intro.length * 1000 - performance.now());
  }
  function hideIntro(): void {
    const img = introImg;
    introImg = null;
    if (!img) return;
    img.classList.add('gone');
    setTimeout(() => {
      img.remove();
      URL.revokeObjectURL(img.src);
    }, 400);
  }

  const player = new Player(screen, {
    onEnded: () => {
      if (loop) player.restart();
      else goNext(true);
    },
    onError: () => {
      if (player.source) radio.markBad(player.source);
      tune();
    },
    onStatus: (s) => {
      status = s;
      clearTimeout(stallTimer);
      // A source stuck "tuning" (offline live stream, slow network) gets skipped.
      if (s === 'tuning') stallTimer = setTimeout(() => tune(), STALL_MS);
      // A little after the new video starts, so its first real frames are showing.
      if (s === 'playing' && unblankOnPlay) setTimeout(() => blankScreen(false), 250);
      render();
    },
  });

  player.setVolume(Number(store.get('volume') ?? 70));

  // Dimmer: "d" steps through these levels (percent of black over the video).
  const DIM_LEVELS = [0, 25, 50, 75];
  const dimLayer = document.querySelector<HTMLElement>('.screen-dim')!;
  let dim = DIM_LEVELS.includes(Number(store.get('dim'))) ? Number(store.get('dim')) : 0;
  const applyDim = () => { dimLayer.style.opacity = String(dim / 100); };
  applyDim();

  // Camcorder-style clock in the on-screen readout (only drawn by themes that show it).
  const stamp = document.querySelector<HTMLElement>('.osd-stamp');
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  setInterval(() => {
    if (!stamp || getComputedStyle(stamp).display === 'none') return;
    const d = new Date();
    const h = d.getHours();
    const pad = (n: number) => String(n).padStart(2, '0');
    stamp.textContent =
      `${h < 12 ? 'AM' : 'PM'} ${h % 12 || 12}:${pad(d.getMinutes())}:${pad(d.getSeconds())}\n` +
      `${MONTHS[d.getMonth()]}. ${d.getDate()} ${d.getFullYear()}`;
  }, 1000);

  const view = (): ViewState => ({
    stations: radio.stations,
    stationIndex: radio.stationIndex,
    editable: !!radio.station.editable,
    subList: radio.subList,
    subIndex: radio.subIndex,
    status,
    volume: player.getVolume(),
    muted: player.isMuted(),
    loop,
    phase: pomodoro.phase,
    timeLeft: formatTime(pomodoro.remaining()),
    font: font.label,
    message,
  });
  const render = () => ui.render(view());

  /** Load a fresh pick for the current station/substation. */
  function tune(): void {
    const next = radio.next();
    store.set('rotation', JSON.stringify(radio.exportRotation()));
    if (!next) {
      if (radio.station.editable) {
        // An empty custom station (or substation): silence, and a hint.
        playingKey = null;
        player.stop();
        flash('empty · press a to add');
        return;
      }
      status = 'idle';
      flash('no signal on this station');
      return;
    }
    playingKey = radio.key;
    player.play(next);
  }

  /** "n" (or a video ending): forward through history if we went back, else a fresh pick. */
  function goNext(ended = false): void {
    const key = radio.key;
    const h = hist(key);
    const cur = here(ended ? 0 : undefined); // a finished video goes back in from the start
    if (cur) {
      h.back.push(cur);
      if (h.back.length > 50) h.back.shift();
    }
    let fwd = h.fwd.pop();
    while (fwd && !radio.has(fwd.source)) fwd = h.fwd.pop();
    if (fwd) {
      playingKey = key;
      player.play(fwd.source, fwd.t);
    } else {
      tune();
    }
  }

  /** "b": back to the previous video on this station, where you left it. */
  function goBack(): void {
    const key = radio.key;
    const h = hist(key);
    let prev = h.back.pop();
    while (prev && !radio.has(prev.source)) prev = h.back.pop();
    if (!prev) {
      flash('nothing before this');
      return;
    }
    const cur = here();
    if (cur) h.fwd.push(cur);
    playingKey = key;
    player.play(prev.source, prev.t);
  }

  /** Pick up where this station/substation left off, or tune in fresh. */
  function resumeOrTune(): void {
    const spot = spots[radio.key];
    if (spot && radio.has(spot.source)) {
      playingKey = radio.key;
      player.play(spot.source, spot.t);
    } else {
      tune();
    }
  }

  /**
   * Jump the dial to a station (and substation), starting on a given video when
   * it belongs there. Used when a theme turns on.
   */
  function jumpTo(target: { station: string; sub?: string; song?: string }): void {
    clearTimeout(tuneTimer);
    if (blanked) unblankOnPlay = true; // the next "playing" is the new video
    saveSpot(); // remember where the old station was
    radio.setStation(target.station);
    if (target.sub) radio.setSub(target.sub);
    store.set('station', radio.station.id);
    if (radio.subId) store.set(`sub.${radio.station.id}`, radio.subId);
    const song = target.song ? { type: 'video' as const, id: target.song } : null;
    if (song && radio.has(song)) {
      playingKey = radio.key;
      player.play(song);
    } else {
      resumeOrTune();
    }
    render();
  }
  /** A jump requested before the radio was started; done as the first thing. */
  let pendingJump: { station: string; sub?: string; song?: string } | null = null;

  // Keep the resume point fresh so a reload also picks up where you were.
  setInterval(() => {
    if (status === 'playing') saveSpot();
  }, 5000);

  let ready: Promise<void> | null = null;
  /** Until when a theme's load-in sound is playing (performance.now() ms). */
  let introUntil = 0;

  // Station/substation changes wait a moment before loading, so quickly passing
  // over a station on the way to another one doesn't load it.
  let tuneTimer: ReturnType<typeof setTimeout> | undefined;
  const tuneSoon = () => {
    clearTimeout(tuneTimer);
    tuneTimer = setTimeout(() => void ready?.then(resumeOrTune), 400);
  };

  const stationChanged = () => {
    store.set('station', radio.station.id);
    tuneSoon();
    render();
  };
  const subChanged = () => {
    const id = radio.subId;
    if (id) store.set(`sub.${radio.station.id}`, id);
    tuneSoon();
    render();
  };

  // --- custom station -------------------------------------------------------------
  const customIndex = radio.stations.indexOf(mine);

  /** Change the custom station, keeping its selected substation (by id) and saving it. */
  function editCustom<T>(change: () => T): T {
    const at = radio.stationIndex;
    radio.setStation(customIndex);
    const subId = radio.subId;
    const result = change();
    radio.setSub(subId ?? 'all'); // a removed substation falls back to "all"
    store.set(`sub.${mine.id}`, radio.subId ?? 'all');
    radio.setStation(at);
    custom.saveCustom(mine);
    return result;
  }

  /** After the custom station changed: if what's playing no longer belongs here, move on. */
  function settleCustom(): void {
    if (radio.station !== mine) return;
    const src = player.source;
    if (playingKey === radio.key && src && radio.has(src)) return;
    void ready?.then(resumeOrTune);
  }

  const ui = new Console(strip, splash, {
    start: () => {
      unlockAudio();
      // The radio waits for a theme's boot animation and its sound, if it has one.
      let lead: Promise<unknown> = Promise.resolve();
      // (Not again if a theme's load-in sound just played for its code.)
      if (performance.now() > introUntil + 300) {
        bootFlicker();
        const theme = THEMES.find((t) => t.id === document.documentElement.dataset.theme);
        if (theme?.intro && !ready) {
          blankScreen(true);
          lead = playIntro(theme).then(async (ms) => {
            if (ms === null) ms = await playSfxSequence(['start']);
            await new Promise((done) => setTimeout(done, ms));
          });
        } else {
          playSfx('start');
        }
      }
      ready ??= Promise.all([player.init(player.getVolume()), lead]).then(() => {
        if (blanked) unblankOnPlay = true; // the next "playing" is the first video
        if (pendingJump) jumpTo(pendingJump);
        else resumeOrTune();
        pendingJump = null;
      });
      ready.catch((err) => flash((err as Error).message));
    },
    station: (delta) => {
      saveSpot();
      radio.turn(delta);
      stationChanged();
    },
    goto: (i) => {
      if (i === radio.stationIndex) return;
      saveSpot();
      radio.setStation(i);
      stationChanged();
    },
    sub: (delta) => {
      saveSpot();
      if (radio.moveSub(delta)) subChanged();
    },
    gotoSub: (pos) => {
      saveSpot();
      if (radio.setSub(pos)) subChanged();
    },
    mute: () => {
      player.toggleMute();
      setSfxMuted(player.isMuted());
      render();
    },
    dim: () => {
      dim = DIM_LEVELS[(DIM_LEVELS.indexOf(dim) + 1) % DIM_LEVELS.length];
      store.set('dim', dim);
      applyDim();
    },
    pause: () => player.togglePause(),
    next: () => void ready?.then(() => goNext()),
    back: () => void ready?.then(goBack),
    restart: () => player.restart(),
    loop: () => {
      loop = !loop;
      render();
    },
    volume: (delta) => {
      player.setVolume(player.getVolume() + delta);
      store.set('volume', player.getVolume());
      render();
    },
    pomodoro: () => pomodoro.toggle(),
    font: () => {
      font = applyFont(nextFont(font.id).id);
      store.set('font', font.id);
      render();
    },
    code: async (text) => {
      const theme = await matchCode(text);
      if (!theme) return null;
      // The same code toggles its theme back off.
      const active = document.documentElement.dataset.theme === theme.id;
      applyTheme(active ? null : theme.id);
      store.set('theme', active ? '' : theme.id);
      if (active) {
        hideIntro();
        playSfx('off', theme.id);
        return { message: theme.off, waitMs: 0 };
      }
      bootFlicker();
      // Turning on: the code sound, then the theme's load-in sound if it has one
      // (with its boot animation, if any). The radio waits for them (paused
      // meanwhile) so they're heard properly.
      let waitMs = 0;
      const wasPlaying = status === 'playing';
      if (hasSfx('start', theme.id)) {
        if (wasPlaying) player.pause();
        let intro: number | null = null;
        if (theme.intro) {
          playSfx('on', theme.id);
          intro = await playIntro(theme);
        }
        waitMs = intro ?? (await playSfxSequence(['on', 'start'], theme.id));
        introUntil = performance.now() + waitMs;
      } else {
        playSfx('on', theme.id);
      }
      // Turning a theme on can also tune the radio to its station/song.
      if (theme.tuneTo) {
        const target = theme.tuneTo;
        // Black screen until the theme's video is playing: no frozen frame from the
        // old video, no thumbnail while the new one loads.
        blankScreen(true);
        if (ready) setTimeout(() => void ready!.then(() => jumpTo(target)), waitMs);
        else pendingJump = target;
      } else if (wasPlaying && hasSfx('start', theme.id)) {
        setTimeout(() => player.togglePause(), waitMs); // resume what was playing
      }
      return { message: theme.on, waitMs };
    },
    fullscreen: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen().catch(() => {});
    },
    addVideo: async (text) => {
      const source = parseYouTube(text);
      if (!source) return 'not a youtube link';
      const info = await custom.lookup(source);
      if (info.ok === false) return 'can’t be embedded';
      if (info.title) source.title = info.title;
      let where = '';
      const added = editCustom(() => {
        const sub = custom.targetSub(mine, radio.subId);
        where = sub.name;
        return custom.addVideo(sub, source);
      });
      if (!added) return `already in ${where}`;
      // Nothing from this list playing yet (it was empty): start the new video.
      if (radio.station === mine && playingKey !== radio.key) {
        void ready?.then(() => {
          playingKey = radio.key;
          player.play(source);
        });
      }
      render();
      return info.title ? `added: ${info.title}` : `added to ${where}`;
    },
    addSub: (name) => {
      if (!name.trim()) return null;
      const sub = editCustom(() => custom.addSub(mine, name));
      if (radio.station === mine) {
        radio.setSub(sub.id);
        store.set(`sub.${mine.id}`, sub.id);
      }
      render();
      return sub.name;
    },
    currentLabel: () => {
      const src = player.source;
      if (radio.station !== mine || !src || !playingKey?.startsWith(`${mine.id}/`)) return null;
      return src.title ?? src.id;
    },
    removeCurrent: () => {
      const src = player.source;
      if (!src) return;
      editCustom(() => custom.removeVideo(mine, src.id));
      settleCustom();
      render();
    },
    removeSub: (pos) => {
      const sub = mine.substations[pos - 1];
      if (!sub) return;
      editCustom(() => custom.removeSub(mine, sub.id));
      settleCustom();
      render();
    },
    exportCustom: () => {
      if (!mine.substations.some((s) => s.sources.length > 0)) return 'nothing to export yet';
      custom.exportCustom(mine);
      return 'exported';
    },
    importCustom: async () => {
      let data: unknown;
      try {
        data = await custom.pickFile();
      } catch (err) {
        return { ok: false, message: (err as Error).message };
      }
      if (data == null) return null; // cancelled
      const added = editCustom(() => custom.mergeCustom(mine, data));
      if (added === null) return { ok: false, message: 'not a custom station file' };
      settleCustom();
      render();
      return { ok: true, message: `imported ${added} video${added === 1 ? '' : 's'}` };
    },
    gotoCustom: () => {
      radio.setStation(customIndex);
      store.set('station', mine.id);
      render();
    },
  });

  // Dev-only handle for poking at the radio from the browser console.
  if (import.meta.env.DEV) Object.assign(window, { __lofi: { radio, player, tune } });

  pomodoro.onTick(render);
  pomodoro.onPhase((phase, from) => {
    // A theme with its own timer sound plays that instead of the chime.
    if (hasSfx('pomodoro') && (phase === 'break' || from === 'break')) {
      playSfx('pomodoro');
      return;
    }
    if (phase === 'break') chime('break');
    if (phase === 'focus' && from === 'break') chime('focus');
  });

  render();
}

void boot();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
