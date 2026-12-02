// Sound effects for the hidden themes.
//
// Files live in src/sfx/<theme id>/<event>.wav, e.g. src/sfx/neon/move.wav.
// Add "-1", "-2"… to the name (move-1.wav, move-2.wav) to have one picked at
// random each time. Any audio format the browser can decode works.
// A theme without a file for an event falls back as listed in FALLBACK, or stays silent.
// Files are only downloaded once their theme is switched on.

import { audioContext } from './chime';
import { THEMES } from './themes';

export type SfxEvent =
  | 'start' // tuning in (first key / click) with the theme on
  | 'on' // the theme's code was entered
  | 'off' // the theme was switched off
  | 'move' // station / substation / menu cursor moved
  | 'type' // a key typed in the bottom-bar prompt
  | 'select' // something picked (Enter, a click, an option)
  | 'back' // Esc closed something
  | 'pomodoro'; // the focus timer switched phase (replaces the chime)

const FALLBACK: Partial<Record<SfxEvent, SfxEvent>> = {
  start: 'on',
  on: 'select',
  off: 'back',
  type: 'move',
};

const VOLUME = 0.55;

// "./sfx/neon/move-2.wav" → theme "neon", event "move"
const urls = import.meta.glob<string>('./sfx/*/*.{wav,mp3,ogg,m4a}', {
  query: '?url',
  import: 'default',
  eager: true,
});
const files = new Map<string, Map<string, string[]>>();
for (const [path, url] of Object.entries(urls)) {
  const m = path.match(/^\.\/sfx\/([^/]+)\/([a-z]+)(?:-\d+)?\.\w+$/);
  if (!m) continue;
  const [, theme, event] = m;
  if (!files.has(theme)) files.set(theme, new Map());
  const events = files.get(theme)!;
  events.set(event, [...(events.get(event) ?? []), url]);
}

const buffers = new Map<string, Promise<AudioBuffer | null>>();
let muted = false;
let last: { url: string; event: SfxEvent | ''; at: number } = { url: '', event: '', at: 0 };

function load(url: string): Promise<AudioBuffer | null> {
  let p = buffers.get(url);
  if (!p) {
    p = fetch(url)
      .then((res) => res.arrayBuffer())
      .then((data) => audioContext().decodeAudioData(data))
      .catch(() => null);
    buffers.set(url, p);
  }
  return p;
}

/** The current theme's id, or null for the default look. */
function currentTheme(): string | null {
  return document.documentElement.dataset.theme ?? null;
}

/** A theme's sound folder: its own, or the one it borrows (Theme.sounds). */
function folder(theme: string): Map<string, string[]> | undefined {
  return files.get(THEMES.find((t) => t.id === theme)?.sounds ?? theme);
}

/** The files for an event, following fallbacks. */
function resolve(theme: string, event: SfxEvent): string[] {
  const events = folder(theme);
  let e: SfxEvent | undefined = event;
  while (e) {
    const list = events?.get(e);
    if (list?.length) return list;
    e = FALLBACK[e];
  }
  return [];
}

/** Whether a theme has its own sound for an event (no fallbacks). */
export function hasSfx(event: SfxEvent, theme = currentTheme()): boolean {
  return !!theme && !!folder(theme)?.get(event)?.length;
}

/** Start downloading a theme's sounds so the first one plays on time. */
export function preloadSfx(theme = currentTheme()): void {
  if (!theme) return;
  for (const list of folder(theme)?.values() ?? []) list.forEach((url) => void load(url));
}

/** Play a theme's sound for an event (the current theme unless given). */
export function playSfx(event: SfxEvent, theme = currentTheme()): void {
  if (muted || !theme) return;
  const list = resolve(theme, event);
  if (list.length === 0) return;
  const url = list[Math.floor(Math.random() * list.length)];
  // Two different events landing on the same sound at once (e.g. "on" then "start",
  // which falls back to it) play it once. Repeats of one event (typing) all play.
  const now = performance.now();
  if (url === last.url && event !== last.event && now - last.at < 400) return;
  last = { url, event, at: now };
  void load(url).then((buffer) => {
    if (!buffer) return;
    const ac = audioContext();
    if (ac.state !== 'running') {
      // Browsers only allow sound after a click or key press. Before that, skip
      // (rather than queueing sounds that would all play at once later).
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      void ac.resume();
    }
    const src = ac.createBufferSource();
    const gain = ac.createGain();
    src.buffer = buffer;
    gain.gain.value = VOLUME;
    src.connect(gain).connect(ac.destination);
    src.start();
  });
}

/** Download (and decode) the sounds for some events, so they can start on time. */
export async function loadSfx(events: SfxEvent[], theme = currentTheme()): Promise<void> {
  if (!theme) return;
  await Promise.all(events.flatMap((event) => resolve(theme, event)).map(load));
}

/**
 * Play several events back to back (e.g. "on" then "start" when a theme's code is
 * entered), right away or heard from `startAt` (a performance.now() time).
 * Resolves, once the sounds are loaded, to how long until they end in ms (0 if
 * nothing plays), so the caller can wait for them to finish.
 */
export async function playSfxSequence(
  events: SfxEvent[],
  theme = currentTheme(),
  startAt?: number,
): Promise<number> {
  if (muted || !theme) return 0;
  const urls: string[] = [];
  for (const event of events) {
    const list = resolve(theme, event);
    const url = list[Math.floor(Math.random() * list.length)];
    // Skip an event that fell back to the sound just before it.
    if (url && url !== urls[urls.length - 1]) urls.push(url);
  }
  const buffers = (await Promise.all(urls.map(load))).filter((b): b is AudioBuffer => !!b);
  if (buffers.length === 0) return 0;
  const ac = audioContext();
  if (ac.state !== 'running') {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return 0;
    void ac.resume();
  }
  // The audio clock vs. the page clock, as of the sound coming out of the speakers
  // (so the output delay is accounted for). Falls back to "now" before it's known.
  const stamp = ac.getOutputTimestamp?.();
  const clock =
    stamp?.contextTime !== undefined && stamp.performanceTime
      ? { ctx: stamp.contextTime, perf: stamp.performanceTime }
      : { ctx: ac.currentTime, perf: performance.now() };
  const toCtx = (perf: number) => clock.ctx + (perf - clock.perf) / 1000;
  const soonest = ac.currentTime + 0.02;
  let at = startAt === undefined ? soonest : Math.max(soonest, toCtx(startAt));
  for (const buffer of buffers) {
    const src = ac.createBufferSource();
    const gain = ac.createGain();
    src.buffer = buffer;
    gain.gain.value = VOLUME;
    src.connect(gain).connect(ac.destination);
    src.start(at);
    at += buffer.duration;
  }
  last = { url: urls[urls.length - 1], event: events[events.length - 1], at: performance.now() };
  return Math.max(0, Math.round(clock.perf + (at - clock.ctx) * 1000 - performance.now()));
}

/** Sound effects follow the radio's mute ("m"). */
export function setSfxMuted(value: boolean): void {
  muted = value;
}
