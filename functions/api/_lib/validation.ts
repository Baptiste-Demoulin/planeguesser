import aircraftDataset from "../../../src/data/aircraft.json";
import type { DailyStatSummary } from "../../../src/types/stats";

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface Env {
  DB?: D1DatabaseLike;
}

export interface StatsRequestContext {
  request: Request;
  env: Env;
}

export interface DailyStatRow {
  day: string;
  completions: number;
  score_sum: number;
  b0: number;
  b1: number;
  b2: number;
  b3: number;
  b4: number;
  b5: number;
  b6: number;
  b7: number;
  b8: number;
  b9: number;
  b10: number;
}

export const MAX_BODY_BYTES = 512;
export const CACHE_CONTROL_GET = "public, max-age=15";
export const CACHE_CONTROL_MUTATION = "no-store";

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export const VALID_MEDIA_IDS: ReadonlySet<string> = new Set(
  aircraftDataset.media.map((asset) => asset.id)
);

export function jsonResponse(
  data: unknown,
  status = 200,
  cacheControl: string = CACHE_CONTROL_MUTATION
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function errorResponse(message: string, status: number): Response {
  return jsonResponse({ error: message }, status, CACHE_CONTROL_MUTATION);
}

export function getUtcDayString(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseUtcDayMs(day: string): number | null {
  const match = DAY_RE.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  if (month < 1 || month > 12 || date < 1 || date > 31) return null;

  const ms = Date.UTC(year, month - 1, date);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== date
  ) {
    return null;
  }
  return ms;
}

export function isValidDayString(day: unknown): day is string {
  if (typeof day !== "string") return false;
  return parseUtcDayMs(day) !== null;
}

/**
 * Validates that `day` is a real YYYY-MM-DD UTC date within ±1 day of `now` UTC.
 */
export function isDayWithinUtcWindow(
  day: unknown,
  now: Date = new Date()
): day is string {
  if (typeof day !== "string") return false;
  const dayMs = parseUtcDayMs(day);
  if (dayMs === null) return false;

  const todayMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  return Math.abs(dayMs - todayMs) <= MS_PER_DAY;
}

export function isValidMediaId(mediaId: unknown): mediaId is string {
  return typeof mediaId === "string" && VALID_MEDIA_IDS.has(mediaId);
}

export function isValidDailyScore(score: unknown): score is number {
  return (
    typeof score === "number" &&
    Number.isInteger(score) &&
    score >= 0 &&
    score <= 10
  );
}

export type ParsedJsonBodyResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: Response };

/**
 * Strictly validates Content-Type (`application/json`), streams at most
 * MAX_BODY_BYTES (512 bytes) to prevent memory abuse, and parses a JSON object.
 */
export async function readJsonBody(
  request: Request
): Promise<ParsedJsonBodyResult> {
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType !== "application/json") {
    return {
      ok: false,
      response: errorResponse("Content-Type must be application/json", 400),
    };
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return {
        ok: false,
        response: errorResponse("Payload too large", 413),
      };
    }
  }

  let rawText = "";
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_BODY_BYTES) {
            await reader.cancel();
            return {
              ok: false,
              response: errorResponse("Payload too large", 413),
            };
          }
          chunks.push(value);
        }
      }
    } catch {
      return {
        ok: false,
        response: errorResponse("Unable to read request body", 400),
      };
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawText = new TextDecoder("utf-8", { fatal: false }).decode(combined);
  } else {
    try {
      rawText = await request.text();
    } catch {
      return {
        ok: false,
        response: errorResponse("Unable to read request body", 400),
      };
    }
    if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
      return {
        ok: false,
        response: errorResponse("Payload too large", 413),
      };
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: errorResponse("Invalid JSON payload", 400),
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: errorResponse("JSON payload must be an object", 400),
    };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

function toSafeCount(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

export function rowToDailySummary(row: DailyStatRow): DailyStatSummary {
  return {
    day: row.day,
    completions: toSafeCount(row.completions),
    scoreSum: toSafeCount(row.score_sum),
    buckets: [
      toSafeCount(row.b0),
      toSafeCount(row.b1),
      toSafeCount(row.b2),
      toSafeCount(row.b3),
      toSafeCount(row.b4),
      toSafeCount(row.b5),
      toSafeCount(row.b6),
      toSafeCount(row.b7),
      toSafeCount(row.b8),
      toSafeCount(row.b9),
      toSafeCount(row.b10),
    ],
  };
}
