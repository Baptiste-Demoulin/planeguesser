import type { MediaAsset } from "../types/game";
import type {
  DailyComparison,
  DailyStatSummary,
  DifficultyTier,
  MediaStat,
} from "../types/stats";

export const MIN_ATTEMPTS_FOR_TIER = 5;

function toSafeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Computes rounded integer accuracy percentage [0..100], or null if attempts <= 0.
 */
export function computeAccuracyPct(attempts: number, correct: number): number | null {
  if (!Number.isFinite(attempts) || !Number.isFinite(correct) || attempts <= 0) {
    return null;
  }
  const clampedCorrect = Math.max(0, Math.min(attempts, correct));
  return Math.round((clampedCorrect / attempts) * 100);
}

/**
 * Classifies community difficulty tier once enough attempts exist (>= 5):
 * - < 45%  => "hard"
 * - 45..75% => "medium"
 * - > 75%  => "easy"
 */
export function classifyDifficulty(
  attempts: number,
  correct: number
): DifficultyTier | null {
  if (
    !Number.isFinite(attempts) ||
    !Number.isFinite(correct) ||
    attempts < MIN_ATTEMPTS_FOR_TIER
  ) {
    return null;
  }
  const clampedCorrect = Math.max(0, Math.min(attempts, correct));
  const pct = (clampedCorrect / attempts) * 100;
  if (pct < 45) return "hard";
  if (pct <= 75) return "medium";
  return "easy";
}

/**
 * Computes global daily average score rounded to 1 decimal place, or null if no completions.
 */
export function computeDailyAverage(daily: DailyStatSummary): number | null {
  if (
    !Number.isFinite(daily.completions) ||
    !Number.isFinite(daily.scoreSum) ||
    daily.completions <= 0
  ) {
    return null;
  }
  const raw = daily.scoreSum / daily.completions;
  const clamped = Math.max(0, Math.min(10, raw));
  return Math.round(clamped * 10) / 10;
}

/**
 * Computes how a user's Daily score (0..10) compares to the global distribution.
 */
export function computeDailyComparison(
  daily: DailyStatSummary,
  userScore: number
): DailyComparison | null {
  if (!Number.isFinite(userScore)) return null;
  const average = computeDailyAverage(daily);
  if (average === null) return null;

  const clampedScore = Math.max(0, Math.min(10, Math.round(userScore)));

  let bucketTotal = 0;
  let strictlyLower = 0;

  for (let score = 0; score <= 10; score += 1) {
    const count = toSafeCount(daily.buckets[score] ?? 0);
    bucketTotal += count;
    if (score < clampedScore) {
      strictlyLower += count;
    }
  }

  const denominator = bucketTotal > 0 ? bucketTotal : toSafeCount(daily.completions);
  if (denominator <= 0) return null;

  const beatPct = Math.max(0, Math.min(100, Math.round((strictlyLower / denominator) * 100)));
  const atOrAbove = Math.max(0, denominator - strictlyLower);
  const topPct = Math.max(1, Math.min(100, Math.round((atOrAbove / denominator) * 100)));

  return {
    average,
    beatPct,
    topPct,
  };
}

/**
 * Sums attempts and correct counts across all media assets belonging to a given aircraft.
 */
export function aggregateAircraftStats(
  aircraftId: string,
  mediaAssets: readonly MediaAsset[],
  mediaStats: Readonly<Record<string, MediaStat>>
): MediaStat {
  let attempts = 0;
  let correct = 0;

  for (const asset of mediaAssets) {
    if (asset.aircraftId !== aircraftId) continue;
    const stat = mediaStats[asset.id];
    if (!stat) continue;
    const safeAttempts = toSafeCount(stat.attempts);
    const safeCorrect = Math.min(safeAttempts, toSafeCount(stat.correct));
    attempts += safeAttempts;
    correct += safeCorrect;
  }

  return { attempts, correct };
}
