// The user's own "custom" station: saved in this browser (localStorage), with
// export / import as a .json file in the same shape as a stations.json entry.

import { parseSources, type Source, type Station, type Substation } from './core/stations';

const STORE_KEY = 'lofi.custom';
export const CUSTOM_ID = 'custom';
/** Where videos go when they're added while "all" is selected. */
const GENERAL = 'general';

export function emptyCustom(): Station {
  return { id: CUSTOM_ID, name: 'custom', sources: [], substations: [], editable: true };
}

export function loadCustom(): Station {
  const station = emptyCustom();
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) mergeCustom(station, JSON.parse(raw));
  } catch {
    /* unreadable: start empty */
  }
  return station;
}

export function saveCustom(station: Station): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(toJson(station)));
  } catch {
    /* private mode / full: nothing we can do */
  }
}

function toJson(station: Station) {
  return { id: station.id, name: station.name, substations: station.substations };
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'sub'
  );
}

/** Find a substation by id, or create it (at the end; "general" goes first). */
function ensureSub(station: Station, id: string, name = id): Substation {
  let sub = station.substations.find((s) => s.id === id);
  if (!sub) {
    sub = { id, name, sources: [] };
    if (id === GENERAL) station.substations.unshift(sub);
    else station.substations.push(sub);
  }
  return sub;
}

/** New substation from a typed name. Reuses one with the same name. */
export function addSub(station: Station, name: string): Substation {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 32);
  const same = station.substations.find((s) => s.name.toLowerCase() === clean.toLowerCase());
  if (same) return same;
  const base = slug(clean);
  let id = base;
  for (let n = 2; station.substations.some((s) => s.id === id) || id === 'all'; n++) id = `${base}-${n}`;
  return ensureSub(station, id, clean);
}

/** The substation new videos go into: the given one, or "general" when on "all". */
export function targetSub(station: Station, subId: string | null): Substation {
  const sub = subId ? station.substations.find((s) => s.id === subId) : undefined;
  return sub ?? ensureSub(station, GENERAL);
}

/** Adds a video to a substation. False if it's already there. */
export function addVideo(sub: Substation, source: Source): boolean {
  if (sub.sources.some((s) => s.id === source.id)) return false;
  sub.sources.push(source);
  return true;
}

/** Removes a video (from every substation it's in). */
export function removeVideo(station: Station, id: string): boolean {
  let removed = false;
  for (const sub of station.substations) {
    const before = sub.sources.length;
    sub.sources = sub.sources.filter((s) => s.id !== id);
    removed ||= sub.sources.length !== before;
  }
  return removed;
}

export function removeSub(station: Station, id: string): boolean {
  const before = station.substations.length;
  station.substations = station.substations.filter((s) => s.id !== id);
  return station.substations.length !== before;
}

/**
 * Merge saved or imported data into the custom station: substations match by id,
 * videos by id, so importing the same file twice adds nothing.
 * Accepts one station object or an array of them; loose "sources" go to "general".
 * Returns how many videos were added, or null if the data isn't a station at all.
 */
export function mergeCustom(station: Station, data: unknown): number | null {
  const list = Array.isArray(data) ? data : [data];
  let recognised = false;
  let added = 0;
  const addAll = (sub: Substation, sources: Source[]) => {
    for (const src of sources) if (addVideo(sub, src)) added++;
  };
  for (const st of list) {
    if (!st || typeof st !== 'object') continue;
    const { sources, substations } = st as { sources?: unknown; substations?: unknown };
    const loose = parseSources(sources);
    if (loose.length > 0) {
      recognised = true;
      addAll(ensureSub(station, GENERAL), loose);
    }
    if (!Array.isArray(substations)) continue;
    for (const sub of substations) {
      if (!sub || typeof sub.id !== 'string') continue;
      recognised = true;
      const id = slug(sub.id);
      const name = typeof sub.name === 'string' && sub.name.trim() ? sub.name.trim() : id;
      addAll(ensureSub(station, id, name), parseSources(sub.sources));
    }
  }
  return recognised ? added : null;
}

/** Download the custom station as radio-focus-custom.json. */
export function exportCustom(station: Station): void {
  const blob = new Blob([JSON.stringify(toJson(station), null, 2) + '\n'], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), {
    href: url,
    download: 'radio-focus-custom.json',
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ask for a .json file and parse it. Resolves null if cancelled; throws on bad JSON. */
export function pickFile(): Promise<unknown | null> {
  return new Promise((resolve, reject) => {
    const input = Object.assign(document.createElement('input'), {
      type: 'file',
      accept: '.json,application/json',
    });
    input.addEventListener('cancel', () => resolve(null));
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        resolve(JSON.parse(await file.text()));
      } catch {
        reject(new Error('that file isn’t valid json'));
      }
    });
    input.click();
  });
}

/**
 * Checks a source with YouTube's oEmbed endpoint: its title, and whether it
 * can be embedded at all. ok is null when YouTube couldn't be asked (offline),
 * in which case the source is added anyway and the player skips it if it fails.
 */
export async function lookup(source: Source): Promise<{ ok: boolean | null; title?: string }> {
  const page =
    source.type === 'playlist'
      ? `https://www.youtube.com/playlist?list=${source.id}`
      : `https://www.youtube.com/watch?v=${source.id}`;
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`,
    );
    if (res.ok) {
      const data = (await res.json()) as { title?: unknown };
      return { ok: true, title: typeof data.title === 'string' ? data.title : undefined };
    }
    return { ok: res.status >= 500 ? null : false };
  } catch {
    return { ok: null };
  }
}
