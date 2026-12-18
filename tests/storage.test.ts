import { describe, expect, it } from "vitest";
import {
  STORAGE_KEYS,
  loadDailyState,
  loadDailyStreak,
  loadHighScore,
  loadLifeStats,
  loadSoundEnabled,
  recordDailyCompletion,
  saveDailyState,
  saveDailyStreak,
  saveHighScore,
  saveLifeStats,
  saveSoundEnabled,
  updateHighScore,
  type StorageLike,
} from "../src/engine/storage";
import type { DailyState, LifeStats } from "../src/types/game";

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class ThrowingStorage implements StorageLike {
  getItem(): string | null {
    throw new Error("SecurityError: storage disabled");
  }
  setItem(): void {
    throw new Error("QuotaExceededError");
  }
  removeItem(): void {
    throw new Error("SecurityError");
  }
}

describe("storage module", () => {
  it("uses planeguesser_v1_* key prefixes", () => {
    for (const key of Object.values(STORAGE_KEYS)) {
      expect(key.startsWith("planeguesser_v1_")).toBe(true);
    }
  });

  it("round-trips life stats and sanitizes corrupted values", () => {
    const store = new MemoryStorage();
    expect(loadLifeStats(store)).toEqual({
      gamesPlayed: 0,
      totalCorrect: 0,
      totalAnswered: 0,
      bestStreak: 0,
    });

    const stats: LifeStats = {
      gamesPlayed: 12,
      totalCorrect: 88,
      totalAnswered: 100,
      bestStreak: 19,
    };
    expect(saveLifeStats(stats, store)).toBe(true);
    expect(loadLifeStats(store)).toEqual(stats);

    // Corrupted JSON
    store.setItem(STORAGE_KEYS.lifeStats, "{broken json");
    expect(loadLifeStats(store)).toEqual({
      gamesPlayed: 0,
      totalCorrect: 0,
      totalAnswered: 0,
      bestStreak: 0,
    });

    // Wrong field types / impossible values
    store.setItem(
      STORAGE_KEYS.lifeStats,
      JSON.stringify({ gamesPlayed: -3, totalCorrect: 50, totalAnswered: 10, bestStreak: "NaN" })
    );
    expect(loadLifeStats(store)).toEqual({
      gamesPlayed: 0,
      totalCorrect: 10,
      totalAnswered: 10,
      bestStreak: 0,
    });
  });

  it("round-trips high scores for endless and timed modes independently", () => {
    const store = new MemoryStorage();
    expect(loadHighScore("endless", store)).toBe(0);
    expect(loadHighScore("timed", store)).toBe(0);

    saveHighScore("endless", 15, store);
    saveHighScore("timed", 240, store);
    expect(loadHighScore("endless", store)).toBe(15);
    expect(loadHighScore("timed", store)).toBe(240);

    expect(updateHighScore("endless", 10, store)).toEqual({ highScore: 15, isNewRecord: false });
    expect(updateHighScore("endless", 22, store)).toEqual({ highScore: 22, isNewRecord: true });
    expect(loadHighScore("endless", store)).toBe(22);

    store.setItem(STORAGE_KEYS.highScoreTimed, "not-a-number");
    expect(loadHighScore("timed", store)).toBe(0);
  });

  it("validates and filters DailyState by date", () => {
    const store = new MemoryStorage();
    const daily: DailyState = {
      date: "2026-06-15",
      answers: [true, false, true],
      correctCount: 2,
      missed: [
        {
          aircraftId: "a350-900",
          mediaSrc: "/media/photos/p_001.webp",
          mediaKind: "photo",
          correctAnswer: "Airbus A350-900",
          userAnswer: "Boeing 787-9",
          model: "Airbus A350-900",
          manufacturer: "Airbus",
        },
      ],
      completed: false,
    };

    expect(saveDailyState(daily, store)).toBe(true);
    expect(loadDailyState("2026-06-15", store)).toEqual(daily);
    expect(loadDailyState("2026-06-16", store)).toBeNull();

    // Corrupted missed entry should return null rather than crashing
    store.setItem(
      STORAGE_KEYS.dailyState,
      JSON.stringify({
        ...daily,
        missed: [{ aircraftId: 123, mediaKind: "video" }],
      })
    );
    expect(loadDailyState("2026-06-15", store)).toBeNull();
  });

  it("tracks consecutive daily streaks and resets on missed days", () => {
    const store = new MemoryStorage();
    expect(loadDailyStreak(store)).toEqual({ current: 0, lastDate: "" });

    expect(recordDailyCompletion("2026-06-15", "2026-06-14", store)).toEqual({
      current: 1,
      lastDate: "2026-06-15",
    });
    // Completing same day twice is idempotent
    expect(recordDailyCompletion("2026-06-15", "2026-06-14", store)).toEqual({
      current: 1,
      lastDate: "2026-06-15",
    });
    // Next consecutive day increments streak
    expect(recordDailyCompletion("2026-06-16", "2026-06-15", store)).toEqual({
      current: 2,
      lastDate: "2026-06-16",
    });
    // Skipping a day resets to 1
    expect(recordDailyCompletion("2026-06-18", "2026-06-17", store)).toEqual({
      current: 1,
      lastDate: "2026-06-18",
    });

    expect(saveDailyStreak({ current: 5, lastDate: "invalid-date" }, store)).toBe(false);
  });

  it("defaults sound to disabled (muted) and persists toggle", () => {
    const store = new MemoryStorage();
    expect(loadSoundEnabled(store)).toBe(false);
    expect(saveSoundEnabled(true, store)).toBe(true);
    expect(loadSoundEnabled(store)).toBe(true);
    store.setItem(STORAGE_KEYS.soundEnabled, "corrupt");
    expect(loadSoundEnabled(store)).toBe(false);
  });

  it("never throws when storage raises exceptions (private browsing / quota)", () => {
    const broken = new ThrowingStorage();
    expect(() => loadLifeStats(broken)).not.toThrow();
    expect(saveLifeStats({ gamesPlayed: 1, totalCorrect: 1, totalAnswered: 1, bestStreak: 1 }, broken)).toBe(false);
    expect(loadHighScore("endless", broken)).toBe(0);
    expect(saveHighScore("timed", 10, broken)).toBe(false);
    expect(loadDailyState("2026-06-15", broken)).toBeNull();
    expect(loadDailyStreak(broken)).toEqual({ current: 0, lastDate: "" });
    expect(loadSoundEnabled(broken)).toBe(false);
    expect(saveSoundEnabled(true, broken)).toBe(false);
  });
});
