import type {
  DailyStatSummary,
  MediaStat,
  StatsSnapshot,
} from "../types/stats";

const REQUEST_TIMEOUT_MS = 3000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNonNegativeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function parseMediaStat(value: unknown): MediaStat | null {
  if (!isRecord(value)) return null;
  const attempts = toNonNegativeInt(value.attempts);
  const correct = toNonNegativeInt(value.correct);
  if (attempts === null || correct === null) return null;
  return {
    attempts,
    correct: Math.min(attempts, correct),
  };
}

function parseDailySummary(value: unknown): DailyStatSummary | null {
  if (!isRecord(value)) return null;
  if (typeof value.day !== "string" || !DAY_RE.test(value.day)) return null;
  const completions = toNonNegativeInt(value.completions);
  const scoreSum = toNonNegativeInt(value.scoreSum);
  if (completions === null || scoreSum === null) return null;
  if (!Array.isArray(value.buckets) || value.buckets.length !== 11) return null;

  const buckets: number[] = [];
  for (const entry of value.buckets) {
    const count = toNonNegativeInt(entry);
    if (count === null) return null;
    buckets.push(count);
  }

  return {
    day: value.day,
    completions,
    scoreSum,
    buckets,
  };
}

function parseStatsSnapshot(value: unknown): StatsSnapshot | null {
  if (!isRecord(value)) return null;
  if (!isRecord(value.media)) return null;

  const media: Record<string, MediaStat> = {};
  for (const [id, rawStat] of Object.entries(value.media)) {
    const stat = parseMediaStat(rawStat);
    if (stat) {
      media[id] = stat;
    }
  }

  let daily: DailyStatSummary | null = null;
  if (value.daily !== null && value.daily !== undefined) {
    daily = parseDailySummary(value.daily);
    if (!daily) return null;
  }

  return { media, daily };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {}
): Promise<unknown> {
  if (typeof fetch !== "function") return null;

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        controller.abort();
      }, REQUEST_TIMEOUT_MS)
    : null;

  try {
    const response = await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) return null;

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return null;
    }

    return await response.json();
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * Fetches aggregate community stats snapshot (all media stats + optional daily summary).
 * Silently returns null if the backend is unavailable (e.g., plain `vite dev`).
 */
export async function fetchStatsSnapshot(
  dayUtc?: string
): Promise<StatsSnapshot | null> {
  const url =
    dayUtc && DAY_RE.test(dayUtc)
      ? `/api/stats?day=${encodeURIComponent(dayUtc)}`
      : "/api/stats";
  const payload = await fetchJsonWithTimeout(url, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  return parseStatsSnapshot(payload);
}

/**
 * Reports one anonymous answer result for a media asset.
 * Silently returns null on any network/server failure.
 */
export async function reportAnswer(
  mediaId: string,
  correct: boolean
): Promise<MediaStat | null> {
  if (typeof mediaId !== "string" || mediaId.length === 0) return null;
  const payload = await fetchJsonWithTimeout("/api/stats/answer", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ mediaId, correct: Boolean(correct) }),
    keepalive: true,
  });
  return parseMediaStat(payload);
}

/**
 * Reports one anonymous completed Daily Challenge score (0..10).
 * Silently returns null on any network/server failure.
 */
export async function reportDailyScore(
  dayUtc: string,
  score: number
): Promise<DailyStatSummary | null> {
  if (!DAY_RE.test(dayUtc) || !Number.isInteger(score) || score < 0 || score > 10) {
    return null;
  }
  const payload = await fetchJsonWithTimeout("/api/stats/daily", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ day: dayUtc, score }),
    keepalive: true,
  });
  return parseDailySummary(payload);
}
