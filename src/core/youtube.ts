// Turns whatever someone pastes (a full YouTube link or a bare ID) into a Source.
// No DOM access, so a future CLI front-end can reuse it.

import type { Source } from './stations';

const VIDEO_ID = /^[\w-]{11}$/;

/**
 * Accepts a bare 11-character video ID, or links like:
 *   youtube.com/watch?v=ID (also m. / music. / www.), youtu.be/ID,
 *   youtube.com/live/ID, /shorts/ID, /embed/ID, youtube.com/playlist?list=PL…
 * Mix links (list=RD…) use their video and ignore the list, since mixes can't be embedded.
 * Returns null for anything else.
 */
export function parseYouTube(input: string): Source | null {
  const text = input.trim();
  if (VIDEO_ID.test(text)) return { type: 'video', id: text };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    return VIDEO_ID.test(parts[0] ?? '') ? { type: 'video', id: parts[0] } : null;
  }
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;

  const v = url.searchParams.get('v');
  if (v && VIDEO_ID.test(v)) return { type: 'video', id: v };

  const [kind, id] = parts;
  if ((kind === 'live' || kind === 'shorts' || kind === 'embed' || kind === 'v') && id && VIDEO_ID.test(id)) {
    return { type: kind === 'live' ? 'live' : 'video', id };
  }

  const list = url.searchParams.get('list');
  if (list && /^(PL|OL|UU)[\w-]+$/.test(list)) return { type: 'playlist', id: list };
  return null;
}
