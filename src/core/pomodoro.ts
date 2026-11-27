// Focus/break timer. No DOM access, so a future CLI front-end can reuse it.

export type Phase = 'idle' | 'focus' | 'break';

export interface PomodoroOptions {
  focusMs: number;
  breakMs: number;
  now?: () => number;
}

type Listener = () => void;

export class Pomodoro {
  private _phase: Phase = 'idle';
  private endsAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tickListeners: Listener[] = [];
  private phaseListeners: ((phase: Phase, from: Phase) => void)[] = [];
  private now: () => number;

  constructor(private opts: PomodoroOptions) {
    this.now = opts.now ?? Date.now;
  }

  get phase(): Phase {
    return this._phase;
  }

  /** Milliseconds left in the current phase (0 when idle). */
  remaining(): number {
    return this._phase === 'idle' ? 0 : Math.max(0, this.endsAt - this.now());
  }

  onTick(fn: Listener): void {
    this.tickListeners.push(fn);
  }

  onPhase(fn: (phase: Phase, from: Phase) => void): void {
    this.phaseListeners.push(fn);
  }

  toggle(): void {
    if (this._phase === 'idle') this.start();
    else this.stop();
  }

  start(): void {
    this.enter('focus');
    if (!this.timer) this.timer = setInterval(() => this.tick(), 250);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.enter('idle');
  }

  private enter(phase: Phase): void {
    const from = this._phase;
    this._phase = phase;
    if (phase === 'focus') this.endsAt = this.now() + this.opts.focusMs;
    if (phase === 'break') this.endsAt = this.now() + this.opts.breakMs;
    this.phaseListeners.forEach((fn) => fn(phase, from));
    this.tickListeners.forEach((fn) => fn());
  }

  private tick(): void {
    if (this._phase !== 'idle' && this.remaining() <= 0) {
      this.enter(this._phase === 'focus' ? 'break' : 'focus');
      return;
    }
    this.tickListeners.forEach((fn) => fn());
  }
}

export function formatTime(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
