export type DifficultyTier = "hard" | "medium" | "easy";

export interface MediaStat {
  attempts: number;
  correct: number;
}

export interface DailyStatSummary {
  day: string;
  completions: number;
  scoreSum: number;
  buckets: number[];
}

export interface StatsSnapshot {
  media: Record<string, MediaStat>;
  daily: DailyStatSummary | null;
}

export interface DailyComparison {
  average: number;
  beatPct: number;
  topPct: number;
}
