import type { DailyState, DailyStreak, LifeStats, MissedItem } from "../types/game";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const STORAGE_KEYS = {
  lifeStats: "planeguesser_v1_lifeStats",
  highScoreEndless: "planeguesser_v1_highScore_endless",
  highScoreTimed: "planeguesser_v1_highScore_timed",
  dailyState: "planeguesser_v1_dailyState",
  dailyStreak: "planeguesser_v1_dailyStreak",
  soundEnabled: "planeguesser_v1_soundEnabled",
} as const;

export type HighScoreMode = "endless" | "timed";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_LIFE_STATS: LifeStats = {
  gamesPlayed: 0,
  totalCorrect: 0,
  totalAnswered: 0,
  bestStreak: 0,
};

const DEFAULT_DAILY_STREAK: DailyStreak = {
  current: 0,
  lastDate: "",
};

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function safeReadRaw(key: string, storage?: StorageLike | null): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteRaw(key: string, value: string, storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeParseJson(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNonNegativeInt(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.floor(value);
}

function isValidMissedItem(value: unknown): value is MissedItem {
  if (!isRecord(value)) return false;
  return (
    typeof value.aircraftId === "string" &&
    typeof value.mediaSrc === "string" &&
    (value.mediaKind === "photo" || value.mediaKind === "illustration") &&
    typeof value.correctAnswer === "string" &&
    typeof value.userAnswer === "string" &&
    typeof value.model === "string" &&
    typeof value.manufacturer === "string"
  );
}

export function loadLifeStats(storage?: StorageLike | null): LifeStats {
  const parsed = safeParseJson(safeReadRaw(STORAGE_KEYS.lifeStats, storage));
  if (!isRecord(parsed)) {
    return { ...DEFAULT_LIFE_STATS };
  }
  const totalAnswered = toNonNegativeInt(parsed.totalAnswered, 0);
  const totalCorrect = Math.min(totalAnswered, toNonNegativeInt(parsed.totalCorrect, 0));
  return {
    gamesPlayed: toNonNegativeInt(parsed.gamesPlayed, 0),
    totalCorrect,
    totalAnswered,
    bestStreak: toNonNegativeInt(parsed.bestStreak, 0),
  };
}

export function saveLifeStats(stats: LifeStats, storage?: StorageLike | null): boolean {
  const sanitized: LifeStats = {
    gamesPlayed: toNonNegativeInt(stats.gamesPlayed, 0),
    totalCorrect: Math.min(
      toNonNegativeInt(stats.totalAnswered, 0),
      toNonNegativeInt(stats.totalCorrect, 0)
    ),
    totalAnswered: toNonNegativeInt(stats.totalAnswered, 0),
    bestStreak: toNonNegativeInt(stats.bestStreak, 0),
  };
  return safeWriteRaw(STORAGE_KEYS.lifeStats, JSON.stringify(sanitized), storage);
}

function getHighScoreKey(mode: HighScoreMode): string {
  return mode === "endless" ? STORAGE_KEYS.highScoreEndless : STORAGE_KEYS.highScoreTimed;
}

export function loadHighScore(mode: HighScoreMode, storage?: StorageLike | null): number {
  const parsed = safeParseJson(safeReadRaw(getHighScoreKey(mode), storage));
  return toNonNegativeInt(parsed, 0);
}

export function saveHighScore(
  mode: HighScoreMode,
  score: number,
  storage?: StorageLike | null
): boolean {
  const sanitized = toNonNegativeInt(score, 0);
  return safeWriteRaw(getHighScoreKey(mode), JSON.stringify(sanitized), storage);
}

export function updateHighScore(
  mode: HighScoreMode,
  candidateScore: number,
  storage?: StorageLike | null
): { highScore: number; isNewRecord: boolean } {
  const current = loadHighScore(mode, storage);
  const candidate = toNonNegativeInt(candidateScore, 0);
  if (candidate > current) {
    saveHighScore(mode, candidate, storage);
    return { highScore: candidate, isNewRecord: true };
  }
  return { highScore: current, isNewRecord: false };
}

export function loadDailyState(
  expectedDate?: string,
  storage?: StorageLike | null
): DailyState | null {
  const parsed = safeParseJson(safeReadRaw(STORAGE_KEYS.dailyState, storage));
  if (!isRecord(parsed)) return null;

  if (typeof parsed.date !== "string" || !DATE_RE.test(parsed.date)) {
    return null;
  }
  if (expectedDate !== undefined && parsed.date !== expectedDate) {
    return null;
  }
  if (!Array.isArray(parsed.answers) || !parsed.answers.every((item) => typeof item === "boolean")) {
    return null;
  }
  if (typeof parsed.completed !== "boolean") {
    return null;
  }
  if (!Array.isArray(parsed.missed)) {
    return null;
  }

  const missed: MissedItem[] = [];
  for (const entry of parsed.missed) {
    if (!isValidMissedItem(entry)) {
      return null;
    }
    missed.push({
      aircraftId: entry.aircraftId,
      mediaSrc: entry.mediaSrc,
      mediaKind: entry.mediaKind,
      correctAnswer: entry.correctAnswer,
      userAnswer: entry.userAnswer,
      model: entry.model,
      manufacturer: entry.manufacturer,
    });
  }

  const answers = parsed.answers.slice();
  const computedCorrect = answers.filter(Boolean).length;
  const storedCorrect = toNonNegativeInt(parsed.correctCount, computedCorrect);
  const correctCount = Math.min(answers.length, storedCorrect);

  const result: DailyState = {
    date: parsed.date,
    answers,
    correctCount,
    missed,
    completed: parsed.completed,
  };
  if (typeof parsed.reported === "boolean") {
    result.reported = parsed.reported;
  }
  return result;
}

export function saveDailyState(state: DailyState, storage?: StorageLike | null): boolean {
  if (!DATE_RE.test(state.date)) {
    return false;
  }
  const answers = state.answers.map(Boolean);
  const sanitized: DailyState = {
    date: state.date,
    answers,
    correctCount: Math.min(answers.length, toNonNegativeInt(state.correctCount, 0)),
    missed: state.missed.filter(isValidMissedItem).map((entry) => ({
      aircraftId: entry.aircraftId,
      mediaSrc: entry.mediaSrc,
      mediaKind: entry.mediaKind,
      correctAnswer: entry.correctAnswer,
      userAnswer: entry.userAnswer,
      model: entry.model,
      manufacturer: entry.manufacturer,
    })),
    completed: Boolean(state.completed),
    ...(typeof state.reported === "boolean" ? { reported: state.reported } : {}),
  };
  return safeWriteRaw(STORAGE_KEYS.dailyState, JSON.stringify(sanitized), storage);
}

export function loadDailyStreak(storage?: StorageLike | null): DailyStreak {
  const parsed = safeParseJson(safeReadRaw(STORAGE_KEYS.dailyStreak, storage));
  if (!isRecord(parsed)) {
    return { ...DEFAULT_DAILY_STREAK };
  }
  const lastDate =
    typeof parsed.lastDate === "string" && (parsed.lastDate === "" || DATE_RE.test(parsed.lastDate))
      ? parsed.lastDate
      : "";
  const current = lastDate === "" ? 0 : toNonNegativeInt(parsed.current, 0);
  return { current, lastDate };
}

export function saveDailyStreak(streak: DailyStreak, storage?: StorageLike | null): boolean {
  const validDate = streak.lastDate === "" || DATE_RE.test(streak.lastDate);
  if (!validDate) return false;
  const sanitized: DailyStreak = {
    current: streak.lastDate === "" ? 0 : toNonNegativeInt(streak.current, 0),
    lastDate: streak.lastDate,
  };
  return safeWriteRaw(STORAGE_KEYS.dailyStreak, JSON.stringify(sanitized), storage);
}

export function recordDailyCompletion(
  todayUtc: string,
  yesterdayUtc: string,
  storage?: StorageLike | null
): DailyStreak {
  const existing = loadDailyStreak(storage);
  if (!DATE_RE.test(todayUtc)) {
    return existing;
  }
  if (existing.lastDate === todayUtc) {
    return existing;
  }
  const nextCurrent = existing.lastDate === yesterdayUtc ? existing.current + 1 : 1;
  const updated: DailyStreak = {
    current: nextCurrent,
    lastDate: todayUtc,
  };
  saveDailyStreak(updated, storage);
  return updated;
}

export function loadSoundEnabled(storage?: StorageLike | null): boolean {
  const raw = safeReadRaw(STORAGE_KEYS.soundEnabled, storage);
  if (raw === null) return false;
  const parsed = safeParseJson(raw);
  if (typeof parsed === "boolean") {
    return parsed;
  }
  return false;
}

export function saveSoundEnabled(enabled: boolean, storage?: StorageLike | null): boolean {
  return safeWriteRaw(STORAGE_KEYS.soundEnabled, JSON.stringify(Boolean(enabled)), storage);
}
