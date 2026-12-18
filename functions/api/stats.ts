import type { MediaStat, StatsSnapshot } from "../../src/types/stats";
import {
  CACHE_CONTROL_GET,
  VALID_MEDIA_IDS,
  errorResponse,
  getUtcDayString,
  isValidDayString,
  jsonResponse,
  rowToDailySummary,
  type DailyStatRow,
  type StatsRequestContext,
} from "./_lib/validation";

interface MediaStatRow {
  media_id: string;
  attempts: number;
  correct: number;
}

const SELECT_ALL_MEDIA_SQL =
  "SELECT media_id, attempts, correct FROM media_stats";

const SELECT_DAILY_SQL =
  "SELECT day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10 FROM daily_stats WHERE day = ?1";

export async function onRequestGet(
  context: StatsRequestContext
): Promise<Response> {
  const db = context.env.DB;
  if (!db) {
    return errorResponse("Stats service unavailable", 503);
  }

  let requestedDay: string | null = null;
  try {
    const url = new URL(context.request.url);
    requestedDay = url.searchParams.get("day");
  } catch {
    return errorResponse("Invalid request URL", 400);
  }

  let day: string;
  if (requestedDay !== null && requestedDay !== "") {
    if (!isValidDayString(requestedDay)) {
      return errorResponse("Invalid day parameter", 400);
    }
    day = requestedDay;
  } else {
    day = getUtcDayString();
  }

  try {
    const [mediaResult, dailyRow] = await Promise.all([
      db.prepare(SELECT_ALL_MEDIA_SQL).all<MediaStatRow>(),
      db.prepare(SELECT_DAILY_SQL).bind(day).first<DailyStatRow>(),
    ]);

    const media: Record<string, MediaStat> = {};
    for (const row of mediaResult.results) {
      if (!VALID_MEDIA_IDS.has(row.media_id)) continue;
      const attempts = Math.max(0, Math.floor(Number(row.attempts) || 0));
      const correct = Math.min(
        attempts,
        Math.max(0, Math.floor(Number(row.correct) || 0))
      );
      if (attempts > 0) {
        media[row.media_id] = { attempts, correct };
      }
    }

    const snapshot: StatsSnapshot = {
      media,
      daily: dailyRow ? rowToDailySummary(dailyRow) : null,
    };

    return jsonResponse(snapshot, 200, CACHE_CONTROL_GET);
  } catch {
    return errorResponse("Internal server error", 500);
  }
}
