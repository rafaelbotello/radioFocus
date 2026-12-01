// Hidden themes, unlocked by typing a code after pressing ">".
// Only a SHA-256 hash of each code is stored, so the codes never appear in the
// source or the built app. To add one, hash the code and add an entry:
//   node -e "console.log(require('crypto').createHash('sha256').update('yourcode').digest('hex'))"
// Then style it in styles.css under :root[data-theme="<id>"].

export interface Theme {
  id: string;
  /** SHA-256 (hex) of the code, lowercase. */
  hash: string;
  /** Shown in the strip when the theme turns on / off. */
  on: string;
  off: string;
  /** Optional: where the radio goes when the theme turns on (and which video to start on). */
  tuneTo?: { station: string; sub?: string; song?: string };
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
    id: 'neon',
    hash: '930a68a51a2db950f58fd3b0b5f1d76f56afaa16e12a418d71ca6c25f2390424',
    on: 'JACKED IN',
    off: 'JACKED OUT',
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

/** Apply a theme by id, or the default look for null. */
export function applyTheme(id: string | null): void {
  const root = document.documentElement;
  if (id && THEMES.some((t) => t.id === id)) root.dataset.theme = id;
  else delete root.dataset.theme;
}
