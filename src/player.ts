// Thin wrapper around the official YouTube IFrame Player API.
// Uses youtube.com (not youtube-nocookie.com) so a signed-in Premium account applies.

import type { Source } from './core/stations';

interface YTPlayer {
  loadVideoById(arg: string | { videoId: string; startSeconds?: number }): void;
  getCurrentTime(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  // Undocumented but long-standing: used to switch captions off.
  unloadModule?(name: string): void;
  setOption?(module: string, option: string, value: unknown): void;
  loadPlaylist(opts: { list: string; listType: 'playlist'; index?: number }): void;
  setShuffle(on: boolean): void;
  playVideoAt(index: number): void;
  getPlaylist(): string[] | null;
  getPlaylistIndex(): number;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  setVolume(v: number): void;
  mute(): void;
  unMute(): void;
  getPlayerState(): number;
}

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: unknown) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export type PlayerStatus = 'idle' | 'tuning' | 'playing' | 'paused';

export interface PlayerEvents {
  onEnded: () => void;
  onError: (code: number) => void;
  onStatus: (status: PlayerStatus) => void;
}

const STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => reject(new Error('could not reach YouTube'));
    document.head.appendChild(s);
  });
}

export class Player {
  private yt: YTPlayer | null = null;
  private current: Source | null = null;
  private volume = 70;
  private muted = false;
  /** Set after loading a playlist; cleared once it's shuffled and started at a random track. */
  private pendingShuffle = false;
  /** When the current source first started playing (ms); 0 until it does. */
  private startedAt = 0;

  constructor(
    private mount: HTMLElement,
    private events: PlayerEvents,
  ) {}

  async init(volume: number): Promise<void> {
    this.volume = volume;
    await loadApi();
    await new Promise<void>((resolve) => {
      this.yt = new window.YT!.Player(this.mount, {
        host: 'https://www.youtube.com',
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          cc_load_policy: 0,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: () => {
            this.yt!.setVolume(this.volume);
            if (this.muted) this.yt!.mute();
            resolve();
          },
          onStateChange: (e: { data: number }) => this.handleState(e.data),
          onError: (e: { data: number }) => this.events.onError(e.data),
          // Fires when YouTube loads a module such as captions; switch them straight back off.
          onApiChange: () => this.hideCaptions(),
        },
      });
    });
  }

  /** Raw YouTube player, for debugging. */
  get raw(): YTPlayer | null {
    return this.yt;
  }

  get source(): Source | null {
    return this.current;
  }

  /** Play a source; startSeconds resumes a video part-way through (ignored for live/playlists). */
  play(source: Source, startSeconds = 0): void {
    if (!this.yt) return;
    this.current = source;
    this.startedAt = 0;
    this.events.onStatus('tuning');
    if (source.type === 'playlist') {
      this.pendingShuffle = true;
      // Without a stop first, YouTube keeps reporting the previous playlist's tracks
      // when one playlist is loaded straight after another.
      this.yt.stopVideo();
      this.yt.loadPlaylist({ list: source.id, listType: 'playlist' });
    } else {
      this.pendingShuffle = false;
      const start = source.type === 'video' && startSeconds > 5 ? Math.floor(startSeconds) : 0;
      this.yt.loadVideoById(start > 0 ? { videoId: source.id, startSeconds: start } : source.id);
    }
  }

  /** Stop and forget the current source (e.g. its station is now empty). */
  stop(): void {
    this.current = null;
    this.pendingShuffle = false;
    this.yt?.stopVideo();
    this.events.onStatus('idle');
  }

  /** Start the current video again from the beginning (for looping). */
  restart(): void {
    this.yt?.seekTo(0, true);
    this.yt?.playVideo();
  }

  /** Seconds into the current video (0 if nothing is loaded). */
  currentTime(): number {
    return this.yt?.getCurrentTime() ?? 0;
  }

  private hideCaptions(): void {
    try {
      this.yt?.unloadModule?.('captions');
      this.yt?.unloadModule?.('cc');
      this.yt?.setOption?.('captions', 'track', {});
    } catch {
      /* not every video has a captions module */
    }
  }

  pause(): void {
    this.yt?.pauseVideo();
  }

  togglePause(): void {
    if (!this.yt) return;
    if (this.yt.getPlayerState() === STATE.PLAYING) this.yt.pauseVideo();
    else this.yt.playVideo();
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(100, Math.round(v)));
    this.yt?.setVolume(this.volume);
  }

  getVolume(): number {
    return this.volume;
  }

  toggleMute(): void {
    this.muted = !this.muted;
    if (this.muted) this.yt?.mute();
    else this.yt?.unMute();
  }

  isMuted(): boolean {
    return this.muted;
  }

  private handleState(state: number): void {
    const yt = this.yt!;
    // A freshly loaded playlist: once YouTube knows its tracks, shuffle and jump
    // to a random one so it doesn't always start on track 1.
    if (this.pendingShuffle) {
      const list = yt.getPlaylist();
      if (list && list.length > 0) {
        this.pendingShuffle = false;
        yt.setShuffle(true);
        yt.playVideoAt(Math.floor(Math.random() * list.length));
        return;
      }
    }
    switch (state) {
      case STATE.ENDED: {
        // Inside a playlist YouTube moves on by itself; only change source at its end.
        const list = this.current?.type === 'playlist' ? yt.getPlaylist() : null;
        if (list && yt.getPlaylistIndex() < list.length - 1) break;
        this.events.onEnded();
        break;
      }
      case STATE.PLAYING:
        if (!this.startedAt) {
          this.startedAt = Date.now();
          // Captions can be forced on by the uploader or your YouTube settings.
          this.hideCaptions();
        }
        this.events.onStatus('playing');
        break;
      case STATE.PAUSED:
        this.events.onStatus('paused');
        break;
      case STATE.BUFFERING:
        this.events.onStatus('tuning');
        break;
    }
  }
}
