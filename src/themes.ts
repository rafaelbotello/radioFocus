// Hidden themes, unlocked by typing a code after pressing ">".
// Only a SHA-256 hash of each code is stored, so the codes never appear in the
// source or the built app. To add one, hash the code and add an entry:
//   node -e "console.log(require('crypto').createHash('sha256').update('yourcode').digest('hex'))"
// Then style it in styles.css under :root[data-theme="<id>"].

import handheldIntro from './sfx/gba/intro.gif?url';

export interface Theme {
  id: string;
  /** SHA-256 (hex) of the code, lowercase. */
  hash: string;
  /** Shown in the strip when the theme turns on / off. */
  on: string;
  off: string;
  /** Optional: where the radio goes when the theme turns on (and which video to start on). */
  tuneTo?: { station: string; sub?: string; song?: string };
  /** Use another theme's sound folder (src/sfx/<id>) instead of its own. */
  sounds?: string;
  /**
   * Optional: an animation (a GIF that plays once) shown on the screen with the
   * load-in ("start") sound, held on its last frame until the video plays. Needs
   * tuneTo (it leaves when the theme's video starts).
   */
  intro?: {
    src: string;
    /** How long it plays, in seconds. */
    length: number;
    /** How far into it (seconds) the load-in sound starts, so their beats line up. */
    soundAt: number;
  };
}

export const THEMES: Theme[] = [
  {
    id: 'terminal',
    hash: '60fe67ed8156498b9a17f3d983bcf3961d7aa8c36e33bf2edf2ccf1706d33fef',
    on: 'ACCESS GRANTED',
    off: 'LOGGED OUT',
    tuneTo: { station: 'gaming', sub: 'fallout', song: 'LxM7soNJC1A' },
  },
  {
    // The amber version of the terminal: same sounds and behaviour.
    id: 'amber',
    hash: '65ea0d9bd9dec84aac1265a5309897444116b12fd92b914d6e3a82beab17aae0',
    on: 'ACCESS GRANTED',
    off: 'LOGGED OUT',
    tuneTo: { station: 'gaming', sub: 'fallout', song: 'wSq08OoVoSY' },
    sounds: 'terminal',
  },
  {
    id: 'neon',
    hash: '930a68a51a2db950f58fd3b0b5f1d76f56afaa16e12a418d71ca6c25f2390424',
    on: 'JACKED IN',
    off: 'JACKED OUT',
  },
  {
    id: 'gold',
    hash: 'c340e4845bc4f9cf9f28d6bcd2e31e689fa783f0bbe83e88b0572d1be42f61d8',
    on: 'CHANNEL FOUND',
    off: 'CHANNEL LOST',
    tuneTo: { station: 'gaming', sub: 'persona' },
  },
  {
    // Old videotape: fog, grain, a tracking band and a camcorder readout.
    id: 'tape',
    hash: '89f1921a62c69be83f8c575f4a3f5d541d1cf4c4e34978071a3847f3850ac1a3',
    on: 'PLAY ▶',
    off: '■ STOP',
    tuneTo: { station: 'ambience' },
  },
  {
    // Backlit, clamshell-era handheld with a boot logo.
    id: 'gba',
    hash: 'c26e57ce338c5af38f838e36fc6a398368b4dcd4fdc69993634345f602552a75',
    on: 'POWER ON',
    off: 'POWER OFF',
    tuneTo: { station: 'gaming', sub: 'pokemon', song: 'YMEblRM4pGc' },
    // The sound's second hit lands on the logo's shine.
    intro: { src: handheldIntro, length: 5.96, soundAt: 1.95 },
  },
];

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The theme whose code this is, or null. Codes are case-insensitive. */
export async function matchCode(code: string): Promise<Theme | null> {
  if (!code || !crypto?.subtle) return null;
  const hash = await sha256(code.trim().toLowerCase());
  return THEMES.find((t) => t.hash === hash) ?? null;
}

/**
 * The "switching on" flicker: adds .booting to <html> for a moment. Only themes
 * that style :root.booting (the terminals) show anything.
 */
export function bootFlicker(): void {
  const root = document.documentElement;
  root.classList.remove('booting');
  void root.offsetWidth; // restart the animation if it's already running
  root.classList.add('booting');
  setTimeout(() => root.classList.remove('booting'), 1500);
}

/** Apply a theme by id, or the default look for null. */
export function applyTheme(id: string | null): void {
  const root = document.documentElement;
  if (id && THEMES.some((t) => t.id === id)) root.dataset.theme = id;
  else delete root.dataset.theme;
}
