// Font switcher. The choice is applied through the --font CSS variable on :root.

import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/vt323/400.css';
import '@fontsource/unifrakturmaguntia/400.css';
// Used by a hidden theme (see styles.css).
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/barlow-condensed/latin-600-italic.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import '@fontsource/pixelify-sans/latin-500.css';
import '@fontsource/pixelify-sans/latin-700.css';

export interface FontChoice {
  id: string;
  label: string;
  family: string;
  /** Size multiplier so every font reads at a similar size. */
  scale: number;
  spacing: string;
}

export const FONTS: FontChoice[] = [
  { id: 'mono', label: 'mono', family: "'JetBrains Mono', ui-monospace, monospace", scale: 1, spacing: '0' },
  // Monocraft is loaded from public/fonts/Monocraft.ttf (see styles.css); VT323 is the fallback.
  { id: 'craft', label: 'craft', family: "'Monocraft', 'VT323', monospace", scale: 1, spacing: '0' },
  { id: 'gothic', label: 'gothic', family: "'UnifrakturMaguntia', serif", scale: 1.25, spacing: '0.06em' },
  { id: 'crt', label: 'crt', family: "'VT323', monospace", scale: 1.35, spacing: '0.02em' },
];

export function applyFont(id: string): FontChoice {
  const font = FONTS.find((f) => f.id === id) ?? FONTS[0];
  const root = document.documentElement.style;
  root.setProperty('--font', font.family);
  root.setProperty('--font-scale', String(font.scale));
  root.setProperty('--font-spacing', font.spacing);
  return font;
}

export function nextFont(currentId: string): FontChoice {
  const i = FONTS.findIndex((f) => f.id === currentId);
  return FONTS[(i + 1) % FONTS.length];
}
