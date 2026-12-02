// Soft two-note chime generated with WebAudio (no audio file needed).

let ctx: AudioContext | null = null;

/** Call from a user gesture so the browser lets audio start later. */
export function unlockAudio(): void {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
}

/** The shared AudioContext (created on first use). */
export function audioContext(): AudioContext {
  ctx ??= new AudioContext();
  return ctx;
}

export function chime(kind: 'focus' | 'break'): void {
  unlockAudio();
  const ac = ctx!;
  // Rising notes when a break starts, falling notes when focus resumes.
  const notes = kind === 'break' ? [659.25, 987.77] : [987.77, 659.25];
  notes.forEach((freq, i) => {
    const t = ac.currentTime + i * 0.35;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    osc.connect(gain).connect(ac.destination);
    osc.start(t);
    osc.stop(t + 1.7);
  });
}
