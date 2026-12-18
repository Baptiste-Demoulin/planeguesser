import {
  CACHE_CONTROL_MUTATION,
  errorResponse,
  isDayWithinUtcWindow,
  isValidDailyScore,
  jsonResponse,
  readJsonBody,
  rowToDailySummary,
  type DailyStatRow,
  type StatsRequestContext,
} from "../_lib/validation";

/**
 * Explicit static SQL statements per score bucket (0..10).
 * Zero dynamic SQL interpolation.
 */
function getDailyUpsertSql(score: number): string | null {
  switch (score) {
    case 0:
      return "INSERT INTO daily_stats (day, completions, score_sum, b0) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b0 = b0 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 1:
      return "INSERT INTO daily_stats (day, completions, score_sum, b1) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b1 = b1 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 2:
      return "INSERT INTO daily_stats (day, completions, score_sum, b2) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b2 = b2 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 3:
      return "INSERT INTO daily_stats (day, completions, score_sum, b3) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b3 = b3 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 4:
      return "INSERT INTO daily_stats (day, completions, score_sum, b4) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b4 = b4 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 5:
      return "INSERT INTO daily_stats (day, completions, score_sum, b5) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b5 = b5 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 6:
      return "INSERT INTO daily_stats (day, completions, score_sum, b6) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b6 = b6 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 7:
      return "INSERT INTO daily_stats (day, completions, score_sum, b7) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b7 = b7 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 8:
      return "INSERT INTO daily_stats (day, completions, score_sum, b8) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b8 = b8 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 9:
      return "INSERT INTO daily_stats (day, completions, score_sum, b9) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b9 = b9 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    case 10:
      return "INSERT INTO daily_stats (day, completions, score_sum, b10) VALUES (?1, 1, ?2, 1) ON CONFLICT(day) DO UPDATE SET completions = completions + 1, score_sum = score_sum + excluded.score_sum, b10 = b10 + 1 RETURNING day, completions, score_sum, b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10";
    default:
      return null;
  }
}

export async function onRequestPost(
  context: StatsRequestContext
): Promise<Response> {
  const db = context.env.DB;
  if (!db) {
    return errorResponse("Stats service unavailable", 503);
  }

  const parsed = await readJsonBody(context.request);
  if (!parsed.ok) {
    return parsed.response;
  }

  const { day, score } = parsed.data;
  if (!isDayWithinUtcWindow(day)) {
    return errorResponse("Day must be a valid UTC date within ±1 day", 400);
  }
  if (!isValidDailyScore(score)) {
    return errorResponse("Score must be an integer between 0 and 10", 400);
  }

  const sql = getDailyUpsertSql(score);
  if (!sql) {
    return errorResponse("Score must be an integer between 0 and 10", 400);
  }

  try {
    const row = await db
      .prepare(sql)
      .bind(day, score)
      .first<DailyStatRow>();

    if (!row) {
      return errorResponse("Unable to record daily score", 500);
    }

    return jsonResponse(rowToDailySummary(row), 200, CACHE_CONTROL_MUTATION);
  } catch {
    return errorResponse("Internal server error", 500);
  }
}
