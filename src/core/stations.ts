// Station + queue logic. No DOM access, so a future CLI front-end can reuse it.

export type SourceType = 'live' | 'video' | 'playlist';

export interface Source {
  type: SourceType;
  /** YouTube video ID, or playlist ID when type is "playlist". */
  id: string;
  /** Optional label (filled in for videos added to the custom station). */
  title?: string;
}

export interface Substation {
  id: string;
  name: string;
  sources: Source[];
}

export interface Station {
  id: string;
  name: string;
  /** Sources of a plain station. Empty for a station that has substations. */
  sources: Source[];
  /** Optional sub-stations (e.g. gaming → zelda, pokemon). Empty for a plain station. */
  substations: Substation[];
  /** The user's own station (saved in the browser): always has a list, even when empty. */
  editable?: boolean;
}

const TYPES: SourceType[] = ['live', 'video', 'playlist'];

export function parseSources(list: unknown): Source[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((src): src is Source => !!src && typeof src.id === 'string' && TYPES.includes(src.type))
    .map((src) => ({
      type: src.type,
      id: src.id,
      ...(typeof src.title === 'string' ? { title: src.title } : {}),
    }));
}

export function parseStations(data: unknown): Station[] {
  if (!Array.isArray(data)) throw new Error('stations.json must be an array');
  return data
    .map((s, i): Station => {
      if (!s || typeof s.id !== 'string') throw new Error(`station #${i + 1} is missing "id"`);
      const substations: Substation[] = Array.isArray(s.substations)
        ? s.substations
            .filter((sub: Substation) => sub && typeof sub.id === 'string')
            .map((sub: Substation) => ({
              id: sub.id,
              name: typeof sub.name === 'string' ? sub.name : sub.id,
              sources: parseSources(sub.sources),
            }))
            // Substations without videos yet are hidden until you add some.
            .filter((sub: Substation) => sub.sources.length > 0)
        : [];
      return {
        id: s.id,
        name: typeof s.name === 'string' ? s.name : s.id,
        sources: substations.length > 0 ? [] : parseSources(s.sources),
        substations,
      };
    })
    .filter((s) => s.sources.length > 0 || s.substations.length > 0);
}

/** Per station/substation rotation state: what has played this cycle, and the last pick. */
interface Rotation {
  counts: Record<string, number>;
  last?: string;
}
export type RotationState = Record<string, Rotation>;

/**
 * Picks what plays next with a shuffle "bag": every source in a station plays once,
 * in random order, before anything repeats. (Going back to an earlier video is
 * handled by the front-end's history, not here.)
 * Sources that failed to load are skipped for the rest of the session.
 *
 * Stations with substations have a list position per station:
 * 0 = "all" (shuffle across every substation), 1..n = a single substation.
 */
export class Radio {
  private index = 0;
  private subPos = new Map<string, number>();
  private rotation: RotationState = {};
  private bad = new Set<string>();

  constructor(
    readonly stations: Station[],
    private random: () => number = Math.random,
  ) {
    if (stations.length === 0) throw new Error('no stations configured');
  }

  get station(): Station {
    return this.stations[this.index];
  }

  get stationIndex(): number {
    return this.index;
  }

  setStation(idOrIndex: string | number): void {
    const i =
      typeof idOrIndex === 'number'
        ? idOrIndex
        : this.stations.findIndex((s) => s.id === idOrIndex);
    if (i < 0 || i >= this.stations.length) return;
    this.index = i;
  }

  /** Move the dial by delta (wraps around). */
  turn(delta: number): void {
    const n = this.stations.length;
    this.index = (((this.index + delta) % n) + n) % n;
  }

  /** Labels of the current station's substation list ("all" first), or [] for a plain station. */
  get subList(): string[] {
    const st = this.station;
    return st.substations.length > 0 || st.editable
      ? ['all', ...st.substations.map((s) => s.name)]
      : [];
  }

  /** Position in the current station's substation list (0 = all). */
  get subIndex(): number {
    // Clamped, in case a substation was removed from under the saved position.
    return Math.min(this.subPos.get(this.station.id) ?? 0, this.station.substations.length);
  }

  /** The playing substation, or null for "all" / a plain station. */
  get substation(): Substation | null {
    const i = this.subIndex;
    return i > 0 ? (this.station.substations[i - 1] ?? null) : null;
  }

  /** Select a substation by list position (0 = all) or by id. Returns true if it changed. */
  setSub(posOrId: number | string): boolean {
    const subs = this.station.substations;
    if (subs.length === 0) return false;
    const pos =
      typeof posOrId === 'number'
        ? posOrId
        : posOrId === 'all'
          ? 0
          : subs.findIndex((s) => s.id === posOrId) + 1;
    if (pos < 0 || pos > subs.length || pos === this.subIndex) return false;
    this.subPos.set(this.station.id, pos);
    return true;
  }

  /** Move through the substation list (no wrap-around). Returns true if it changed. */
  moveSub(delta: number): boolean {
    const max = this.station.substations.length;
    if (max === 0) return false;
    return this.setSub(Math.max(0, Math.min(max, this.subIndex + delta)));
  }

  /** Id of the selected substation ("all" when shuffling), or null for a plain station. */
  get subId(): string | null {
    if (this.station.substations.length === 0 && !this.station.editable) return null;
    return this.substation?.id ?? 'all';
  }

  markBad(source: Source): void {
    this.bad.add(source.id);
  }

  private currentSources(): Source[] {
    const station = this.station;
    if (station.substations.length === 0) return station.sources;
    const sub = this.substation;
    return sub ? sub.sources : station.substations.flatMap((s) => s.sources);
  }

  /** True if this source still belongs to the current station/substation and hasn't failed. */
  has(source: Source): boolean {
    return !this.bad.has(source.id) && this.currentSources().some((s) => s.id === source.id);
  }

  /** Identifies the current station/substation, e.g. "gaming/zelda" or "lofi/". */
  get key(): string {
    return `${this.station.id}/${this.subId ?? ''}`;
  }

  /** Next source for the current station/substation, or null if every source failed. */
  next(): Source | null {
    const usable = this.currentSources().filter((s) => !this.bad.has(s.id));
    if (usable.length === 0) return null;

    const rot = (this.rotation[this.key] ??= { counts: {} });
    const plays = (id: string) => rot.counts[id] ?? 0;

    // Eligible: not played yet this cycle.
    let pool = usable.filter((s) => plays(s.id) === 0);
    if (pool.length === 0) {
      // Everything has had its turn: start a new cycle.
      rot.counts = {};
      pool = usable;
    }
    // Never the same thing twice in a row when there's a choice.
    if (pool.length > 1) pool = pool.filter((s) => s.id !== rot.last);

    const pick = pool[Math.floor(this.random() * pool.length)];
    rot.counts[pick.id] = plays(pick.id) + 1;
    rot.last = pick.id;
    return pick;
  }

  exportRotation(): RotationState {
    return this.rotation;
  }

  importRotation(state: unknown): void {
    if (state && typeof state === 'object') this.rotation = state as RotationState;
  }
}
