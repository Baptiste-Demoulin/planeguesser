import {
  loadSoundEnabled,
  saveSoundEnabled,
  type StorageLike,
} from "../engine/storage";

export type SoundEffect =
  | "correct"
  | "wrong"
  | "milestone"
  | "gameEndGood"
  | "gameEndBad";

interface ToneStep {
  frequency: number;
  offsetSec: number;
  durationSec: number;
  gain: number;
  type: OscillatorType;
}

type AudioContextConstructor = new () => AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof globalThis === "undefined") return null;
  const win = globalThis as typeof globalThis & {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

const SOUND_PATTERNS: Record<SoundEffect, readonly ToneStep[]> = {
  // Subtle avionics confirmation dual-chime
  correct: [
    { frequency: 880, offsetSec: 0, durationSec: 0.075, gain: 0.065, type: "sine" },
    { frequency: 1174.66, offsetSec: 0.065, durationSec: 0.11, gain: 0.06, type: "sine" },
  ],
  // Muted low cockpit caution tone
  wrong: [
    { frequency: 233.08, offsetSec: 0, durationSec: 0.09, gain: 0.07, type: "triangle" },
    { frequency: 185, offsetSec: 0.085, durationSec: 0.14, gain: 0.065, type: "triangle" },
  ],
  // Crisp ascending 3-tone streak chime
  milestone: [
    { frequency: 659.25, offsetSec: 0, durationSec: 0.07, gain: 0.055, type: "sine" },
    { frequency: 880, offsetSec: 0.065, durationSec: 0.08, gain: 0.06, type: "sine" },
    { frequency: 1318.51, offsetSec: 0.135, durationSec: 0.14, gain: 0.065, type: "sine" },
  ],
  // Clean positive mission-complete cadence
  gameEndGood: [
    { frequency: 587.33, offsetSec: 0, durationSec: 0.08, gain: 0.055, type: "sine" },
    { frequency: 783.99, offsetSec: 0.08, durationSec: 0.08, gain: 0.06, type: "sine" },
    { frequency: 987.77, offsetSec: 0.16, durationSec: 0.09, gain: 0.06, type: "sine" },
    { frequency: 1174.66, offsetSec: 0.25, durationSec: 0.18, gain: 0.065, type: "sine" },
  ],
  // Gentle standby descending pair
  gameEndBad: [
    { frequency: 329.63, offsetSec: 0, durationSec: 0.11, gain: 0.055, type: "triangle" },
    { frequency: 246.94, offsetSec: 0.12, durationSec: 0.18, gain: 0.05, type: "triangle" },
  ],
};

export class SoundManager {
  private ctx: AudioContext | null = null;
  private enabled: boolean;
  private readonly storage?: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage;
    this.enabled = loadSoundEnabled(this.storage);
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled);
    saveSoundEnabled(this.enabled, this.storage);
    if (this.enabled) {
      this.unlock();
    }
  }

  public toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  /**
   * Lazily initializes or resumes the AudioContext on a user gesture.
   * Silently no-ops if Web Audio is unavailable or blocked.
   */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      try {
        void ctx.resume();
      } catch {
        // Ignore browser autoplay restrictions.
      }
    }
  }

  public play(effect: SoundEffect): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      const steps = SOUND_PATTERNS[effect];
      const baseTime = ctx.currentTime + 0.005;

      for (const step of steps) {
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        const start = baseTime + step.offsetSec;
        const attackEnd = start + 0.008;
        const end = start + step.durationSec;

        osc.type = step.type;
        osc.frequency.setValueAtTime(step.frequency, start);

        gainNode.gain.setValueAtTime(0.0001, start);
        gainNode.gain.linearRampToValueAtTime(step.gain, attackEnd);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, end);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc.start(start);
        osc.stop(end + 0.01);
      }
    } catch {
      // Never allow audio failures to interrupt gameplay.
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }
}

export const soundManager = new SoundManager();
