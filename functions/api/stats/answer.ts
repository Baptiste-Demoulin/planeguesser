import {
  CACHE_CONTROL_MUTATION,
  errorResponse,
  isValidMediaId,
  jsonResponse,
  readJsonBody,
  type StatsRequestContext,
} from "../_lib/validation";

interface MediaUpsertRow {
  media_id: string;
  attempts: number;
  correct: number;
}

const UPSERT_MEDIA_STAT_SQL =
  "INSERT INTO media_stats (media_id, attempts, correct) VALUES (?1, 1, ?2) ON CONFLICT(media_id) DO UPDATE SET attempts = attempts + 1, correct = correct + excluded.correct RETURNING media_id, attempts, correct";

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

  const { mediaId, correct } = parsed.data;
  if (!isValidMediaId(mediaId)) {
    return errorResponse("Invalid or unknown mediaId", 400);
  }
  if (typeof correct !== "boolean") {
    return errorResponse("Field 'correct' must be a boolean", 400);
  }

  try {
    const row = await db
      .prepare(UPSERT_MEDIA_STAT_SQL)
      .bind(mediaId, correct ? 1 : 0)
      .first<MediaUpsertRow>();

    if (!row) {
      return errorResponse("Unable to record answer", 500);
    }

    const attempts = Math.max(0, Math.floor(Number(row.attempts) || 0));
    const correctCount = Math.min(
      attempts,
      Math.max(0, Math.floor(Number(row.correct) || 0))
    );

    return jsonResponse(
      {
        mediaId: row.media_id,
        attempts,
        correct: correctCount,
      },
      200,
      CACHE_CONTROL_MUTATION
    );
  } catch {
    return errorResponse("Internal server error", 500);
  }
}
