import { safeStorageGetString, safeStorageSet } from "./safeStorage";

const SOUND_ENABLED_KEY = "rased_sound_enabled";

let sharedCtx: AudioContext | null = null;

export function isSoundEnabled(): boolean {
  const raw = safeStorageGetString(SOUND_ENABLED_KEY, "true");
  return raw !== "false";
}

export function setSoundEnabled(enabled: boolean): void {
  safeStorageSet(SOUND_ENABLED_KEY, enabled ? "true" : "false");
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined" || !isSoundEnabled()) return null;
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctx();
  }
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

/**
 * Crisp referee double-peep whistle for Match Kickoff & Full Time
 */
export function playWhistle(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const playPeep = (start: number, duration: number) => {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const masterGain = ctx.createGain();

    osc1.type = "sine";
    osc2.type = "triangle";
    osc1.frequency.setValueAtTime(2820, start);
    osc2.frequency.setValueAtTime(3040, start);

    // Classic pea-whistle trill
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(36, start);
    lfoGain.gain.setValueAtTime(95, start);
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);

    masterGain.gain.setValueAtTime(0.0001, start);
    masterGain.gain.exponentialRampToValueAtTime(0.11, start + 0.02);
    masterGain.gain.setValueAtTime(0.11, start + duration - 0.03);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc1.connect(masterGain);
    osc2.connect(masterGain);
    masterGain.connect(ctx.destination);

    osc1.start(start);
    osc2.start(start);
    lfo.start(start);

    osc1.stop(start + duration);
    osc2.stop(start + duration);
    lfo.stop(start + duration);
  };

  playPeep(now, 0.14);
  playPeep(now + 0.2, 0.28);
}

/**
 * Energetic stadium goal fanfare chord when a goal is logged
 */
export function playGoalHorn(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 - E5 - G5 - C6

  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = now + i * 0.055;
    const duration = 0.26;

    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration);
  });
}

/**
 * Tactile click/pop when updating manual stats
 */
export function playStatClick(positive = true): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(positive ? 580 : 360, now);
  osc.frequency.exponentialRampToValueAtTime(positive ? 740 : 280, now + 0.06);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.07, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.08);
}

/**
 * Broadcast mic start / stop chime
 */
export function playMicToggle(starting: boolean): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const freqs = starting ? [640, 880] : [760, 520];
  freqs.forEach((f, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = now + idx * 0.07;

    osc.type = "sine";
    osc.frequency.setValueAtTime(f, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.06, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.12);
  });
}
