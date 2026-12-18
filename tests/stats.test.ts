import { afterEach, describe, expect, it, vi } from "vitest";
import aircraftDataset from "../src/data/aircraft.json";
import {
  fetchStatsSnapshot,
  reportAnswer,
  reportDailyScore,
} from "../src/api/statsClient";
import {
  MIN_ATTEMPTS_FOR_TIER,
  aggregateAircraftStats,
  classifyDifficulty,
  computeAccuracyPct,
  computeDailyAverage,
  computeDailyComparison,
} from "../src/engine/statsMath";
import type { MediaAsset } from "../src/types/game";
import type { DailyStatSummary } from "../src/types/stats";
import {
  MAX_BODY_BYTES,
  VALID_MEDIA_IDS,
  getUtcDayString,
  isDayWithinUtcWindow,
  isValidDailyScore,
  isValidDayString,
  isValidMediaId,
  readJsonBody,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type DailyStatRow,
} from "../functions/api/_lib/validation";
import { onRequestGet as getStatsHandler } from "../functions/api/stats";
import { onRequestPost as postAnswerHandler } from "../functions/api/stats/answer";
import { onRequestPost as postDailyHandler } from "../functions/api/stats/daily";

const SAMPLE_MEDIA_ID = aircraftDataset.media[0]?.id ?? "";

class MockD1Database implements D1DatabaseLike {
  public readonly mediaTable = new Map<string, { attempts: number; correct: number }>();
  public readonly dailyTable = new Map<string, DailyStatRow>();
  public readonly executedQueries: Array<{ query: string; params: unknown[] }> = [];
  public failNext = false;

  prepare(query: string): D1PreparedStatementLike {
    const db = this;
    let boundParams: unknown[] = [];

    const stmt: D1PreparedStatementLike = {
      bind(...values: unknown[]) {
        boundParams = values;
        return stmt;
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        db.executedQueries.push({ query, params: boundParams });
        if (db.failNext) {
          db.failNext = false;
          throw new Error("SQLITE_BUSY: secret internal details");
        }

        if (query.startsWith("INSERT INTO media_stats")) {
          const mediaId = String(boundParams[0]);
          const correctInc = Number(boundParams[1]);
          const prev = db.mediaTable.get(mediaId) ?? { attempts: 0, correct: 0 };
          const next = {
            attempts: prev.attempts + 1,
            correct: prev.correct + correctInc,
          };
          db.mediaTable.set(mediaId, next);
          return {
            media_id: mediaId,
            attempts: next.attempts,
            correct: next.correct,
          } as unknown as T;
        }

        if (query.startsWith("INSERT INTO daily_stats")) {
          const day = String(boundParams[0]);
          const score = Number(boundParams[1]);
          const bucketMatch = /\b(b(?:10|[0-9]))\b/.exec(query);
          const bucketCol = bucketMatch?.[1] as keyof DailyStatRow | undefined;

          const prev: DailyStatRow = db.dailyTable.get(day) ?? {
            day,
            completions: 0,
            score_sum: 0,
            b0: 0,
            b1: 0,
            b2: 0,
            b3: 0,
            b4: 0,
            b5: 0,
            b6: 0,
            b7: 0,
            b8: 0,
            b9: 0,
            b10: 0,
          };

          const next: DailyStatRow = {
            ...prev,
            completions: prev.completions + 1,
            score_sum: prev.score_sum + score,
          };
          if (bucketCol && bucketCol !== "day") {
            next[bucketCol] = (next[bucketCol] as number) + 1;
          }
          db.dailyTable.set(day, next);
          return next as unknown as T;
        }

        if (query.includes("FROM daily_stats WHERE day = ?1")) {
          const day = String(boundParams[0]);
          return (db.dailyTable.get(day) ?? null) as unknown as T | null;
        }

        return null;
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        db.executedQueries.push({ query, params: boundParams });
        if (db.failNext) {
          db.failNext = false;
          throw new Error("SQLITE_CORRUPT: secret path /var/d1");
        }

        if (query.includes("FROM media_stats")) {
          const results = Array.from(db.mediaTable.entries()).map(([media_id, stat]) => ({
            media_id,
            attempts: stat.attempts,
            correct: stat.correct,
          }));
          return { results: results as unknown as T[] };
        }

        return { results: [] };
      },
    };

    return stmt;
  }
}

describe("statsMath", () => {
  it("computes accuracy percentages and clamps edge cases", () => {
    expect(computeAccuracyPct(0, 0)).toBeNull();
    expect(computeAccuracyPct(-1, 0)).toBeNull();
    expect(computeAccuracyPct(10, 7)).toBe(70);
    expect(computeAccuracyPct(3, 2)).toBe(67);
    expect(computeAccuracyPct(5, 9)).toBe(100);
    expect(computeAccuracyPct(5, -2)).toBe(0);
  });

  it("classifies difficulty tiers with MIN_ATTEMPTS_FOR_TIER = 5", () => {
    expect(MIN_ATTEMPTS_FOR_TIER).toBe(5);
    expect(classifyDifficulty(4, 0)).toBeNull();
    expect(classifyDifficulty(4, 4)).toBeNull();

    // < 45% => hard
    expect(classifyDifficulty(10, 4)).toBe("hard");
    expect(classifyDifficulty(100, 44)).toBe("hard");

    // 45%..75% => medium (inclusive boundaries)
    expect(classifyDifficulty(100, 45)).toBe("medium");
    expect(classifyDifficulty(10, 6)).toBe("medium");
    expect(classifyDifficulty(100, 75)).toBe("medium");

    // > 75% => easy
    expect(classifyDifficulty(100, 76)).toBe("easy");
    expect(classifyDifficulty(5, 4)).toBe("easy");
  });

  it("computes daily average and global comparison accurately", () => {
    const emptyDaily: DailyStatSummary = {
      day: "2026-06-15",
      completions: 0,
      scoreSum: 0,
      buckets: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    };
    expect(computeDailyAverage(emptyDaily)).toBeNull();
    expect(computeDailyComparison(emptyDaily, 8)).toBeNull();

    // 10 pilots: scores [4, 5, 6, 6, 7, 7, 7, 8, 9, 10] => sum = 69, avg = 6.9
    const daily: DailyStatSummary = {
      day: "2026-06-15",
      completions: 10,
      scoreSum: 69,
      buckets: [0, 0, 0, 0, 1, 1, 2, 3, 1, 1, 1],
    };
    expect(computeDailyAverage(daily)).toBe(6.9);

    // Score 8 beats 7 pilots (4,5,6,6,7,7,7) out of 10 => beatPct 70%, topPct 30%
    expect(computeDailyComparison(daily, 8)).toEqual({
      average: 6.9,
      beatPct: 70,
      topPct: 30,
    });

    // Score 10 beats 9 out of 10 => beatPct 90%, topPct 10%
    expect(computeDailyComparison(daily, 10)).toEqual({
      average: 6.9,
      beatPct: 90,
      topPct: 10,
    });

    // Score 0 beats 0 out of 10 => beatPct 0%, topPct 100%
    expect(computeDailyComparison(daily, 0)).toEqual({
      average: 6.9,
      beatPct: 0,
      topPct: 100,
    });
  });

  it("aggregates aircraft stats across multiple media assets", () => {
    const assets: MediaAsset[] = [
      {
        id: "m1",
        aircraftId: "a350-900",
        kind: "photo",
        src: "/media/photos/1.webp",
        width: 1200,
        height: 800,
        author: "A",
        license: "CC0",
        licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:1.jpg",
      },
      {
        id: "m2",
        aircraftId: "a350-900",
        kind: "illustration",
        src: "/media/illustrations/2.webp",
        width: 1200,
        height: 760,
        author: "B",
        license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:2.png",
      },
      {
        id: "m3",
        aircraftId: "b787-9",
        kind: "photo",
        src: "/media/photos/3.webp",
        width: 1200,
        height: 800,
        author: "C",
        license: "CC0",
        licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:3.jpg",
      },
    ];

    const stats = {
      m1: { attempts: 10, correct: 8 },
      m2: { attempts: 5, correct: 2 },
      m3: { attempts: 20, correct: 19 },
    };

    expect(aggregateAircraftStats("a350-900", assets, stats)).toEqual({
      attempts: 15,
      correct: 10,
    });
    expect(aggregateAircraftStats("unknown-plane", assets, stats)).toEqual({
      attempts: 0,
      correct: 0,
    });
  });
});

describe("API validation & security guards", () => {
  it("validates mediaId against dataset and rejects SQL injection attempts", () => {
    expect(VALID_MEDIA_IDS.size).toBeGreaterThan(0);
    expect(isValidMediaId(SAMPLE_MEDIA_ID)).toBe(true);
    expect(isValidMediaId("nonexistent-id")).toBe(false);
    expect(isValidMediaId("' OR 1=1 --")).toBe(false);
    expect(isValidMediaId("p_001; DROP TABLE media_stats;--")).toBe(false);
    expect(isValidMediaId(123)).toBe(false);
    expect(isValidMediaId(null)).toBe(false);
  });

  it("validates UTC day format, real calendar dates, and ±1 day window", () => {
    const fixedNow = new Date("2026-06-15T12:00:00.000Z");

    expect(isValidDayString("2026-06-15")).toBe(true);
    expect(isValidDayString("2026-02-31")).toBe(false);
    expect(isValidDayString("2026-13-01")).toBe(false);
    expect(isValidDayString("2026-06-15; DROP TABLE daily_stats")).toBe(false);

    expect(isDayWithinUtcWindow("2026-06-14", fixedNow)).toBe(true);
    expect(isDayWithinUtcWindow("2026-06-15", fixedNow)).toBe(true);
    expect(isDayWithinUtcWindow("2026-06-16", fixedNow)).toBe(true);
    expect(isDayWithinUtcWindow("2026-06-13", fixedNow)).toBe(false);
    expect(isDayWithinUtcWindow("2026-06-17", fixedNow)).toBe(false);
    expect(isDayWithinUtcWindow("2020-01-01", fixedNow)).toBe(false);
  });

  it("validates strict integer daily scores 0..10", () => {
    for (let s = 0; s <= 10; s += 1) {
      expect(isValidDailyScore(s)).toBe(true);
    }
    expect(isValidDailyScore(-1)).toBe(false);
    expect(isValidDailyScore(11)).toBe(false);
    expect(isValidDailyScore(7.5)).toBe(false);
    expect(isValidDailyScore("7")).toBe(false);
    expect(isValidDailyScore(Number.NaN)).toBe(false);
  });

  it("rejects wrong Content-Type, malformed JSON, non-object JSON, and payloads > 512 bytes", async () => {
    const badTypeReq = new Request("https://planeguesser.com/api/stats/answer", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ mediaId: SAMPLE_MEDIA_ID, correct: true }),
    });
    const badType = await readJsonBody(badTypeReq);
    expect(badType.ok).toBe(false);
    if (!badType.ok) expect(badType.response.status).toBe(400);

    const invalidJsonReq = new Request("https://planeguesser.com/api/stats/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    const invalidJson = await readJsonBody(invalidJsonReq);
    expect(invalidJson.ok).toBe(false);
    if (!invalidJson.ok) expect(invalidJson.response.status).toBe(400);

    const arrayReq = new Request("https://planeguesser.com/api/stats/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([1, 2, 3]),
    });
    const arrayRes = await readJsonBody(arrayReq);
    expect(arrayRes.ok).toBe(false);
    if (!arrayRes.ok) expect(arrayRes.response.status).toBe(400);

    // Oversized body (> 512 bytes) without Content-Length header
    const hugePayload = JSON.stringify({
      mediaId: SAMPLE_MEDIA_ID,
      padding: "x".repeat(MAX_BODY_BYTES + 100),
    });
    const hugeReq = new Request("https://planeguesser.com/api/stats/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: hugePayload,
    });
    const hugeRes = await readJsonBody(hugeReq);
    expect(hugeRes.ok).toBe(false);
    if (!hugeRes.ok) expect(hugeRes.response.status).toBe(413);
  });
});

describe("Cloudflare Pages Functions handlers (mocked D1)", () => {
  it("handles POST /api/stats/answer, POST /api/stats/daily, and GET /api/stats end-to-end", async () => {
    const db = new MockD1Database();
    const todayUtc = getUtcDayString();

    // 1. Record two answers (1 correct, 1 wrong)
    const res1 = await postAnswerHandler({
      request: new Request("https://planeguesser.com/api/stats/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: SAMPLE_MEDIA_ID, correct: true }),
      }),
      env: { DB: db },
    });
    expect(res1.status).toBe(200);
    expect(res1.headers.get("Cache-Control")).toBe("no-store");
    expect(await res1.json()).toEqual({
      mediaId: SAMPLE_MEDIA_ID,
      attempts: 1,
      correct: 1,
    });

    const res2 = await postAnswerHandler({
      request: new Request("https://planeguesser.com/api/stats/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: SAMPLE_MEDIA_ID, correct: false }),
      }),
      env: { DB: db },
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      mediaId: SAMPLE_MEDIA_ID,
      attempts: 2,
      correct: 1,
    });

    // 2. Record daily scores across edge & middle buckets (0, 7, 10)
    for (const score of [0, 7, 10]) {
      const dailyRes = await postDailyHandler({
        request: new Request("https://planeguesser.com/api/stats/daily", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ day: todayUtc, score }),
        }),
        env: { DB: db },
      });
      expect(dailyRes.status).toBe(200);
      expect(dailyRes.headers.get("Cache-Control")).toBe("no-store");
    }

    // 3. Fetch full snapshot via GET /api/stats
    const getRes = await getStatsHandler({
      request: new Request(`https://planeguesser.com/api/stats?day=${todayUtc}`, {
        method: "GET",
      }),
      env: { DB: db },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Cache-Control")).toBe("public, max-age=15");
    expect(await getRes.json()).toEqual({
      media: {
        [SAMPLE_MEDIA_ID]: { attempts: 2, correct: 1 },
      },
      daily: {
        day: todayUtc,
        completions: 3,
        scoreSum: 17,
        buckets: [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
      },
    });
  });

  it("rejects invalid payloads cleanly with 400 and never leaks DB errors on 500", async () => {
    const db = new MockD1Database();
    const todayUtc = getUtcDayString();

    // Unknown mediaId
    const badMedia = await postAnswerHandler({
      request: new Request("https://planeguesser.com/api/stats/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: "fake_id", correct: true }),
      }),
      env: { DB: db },
    });
    expect(badMedia.status).toBe(400);

    // Non-boolean correct
    const badCorrect = await postAnswerHandler({
      request: new Request("https://planeguesser.com/api/stats/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: SAMPLE_MEDIA_ID, correct: "yes" }),
      }),
      env: { DB: db },
    });
    expect(badCorrect.status).toBe(400);

    // Out-of-window daily date
    const badDate = await postDailyHandler({
      request: new Request("https://planeguesser.com/api/stats/daily", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day: "2020-01-01", score: 8 }),
      }),
      env: { DB: db },
    });
    expect(badDate.status).toBe(400);

    // Out-of-range score
    const badScore = await postDailyHandler({
      request: new Request("https://planeguesser.com/api/stats/daily", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ day: todayUtc, score: 11 }),
      }),
      env: { DB: db },
    });
    expect(badScore.status).toBe(400);

    // Invalid GET day parameter
    const badGetDay = await getStatsHandler({
      request: new Request("https://planeguesser.com/api/stats?day=invalid", {
        method: "GET",
      }),
      env: { DB: db },
    });
    expect(badGetDay.status).toBe(400);

    // Internal DB error must not leak internal messages
    db.failNext = true;
    const errRes = await postAnswerHandler({
      request: new Request("https://planeguesser.com/api/stats/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: SAMPLE_MEDIA_ID, correct: true }),
      }),
      env: { DB: db },
    });
    expect(errRes.status).toBe(500);
    const errJson = (await errRes.json()) as { error: string };
    expect(errJson).toEqual({ error: "Internal server error" });

    // Missing DB binding returns 503
    const noDbRes = await getStatsHandler({
      request: new Request("https://planeguesser.com/api/stats", { method: "GET" }),
      env: {},
    });
    expect(noDbRes.status).toBe(503);
  });
});

describe("statsClient resilience", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null silently on 404, non-JSON HTML fallback, or network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<!doctype html><html></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        })
      )
    );
    expect(await fetchStatsSnapshot("2026-06-15")).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 }))
    );
    expect(await reportAnswer(SAMPLE_MEDIA_ID, true)).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
    );
    expect(await reportDailyScore("2026-06-15", 8)).toBeNull();
  });

  it("parses valid JSON responses cleanly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            media: { [SAMPLE_MEDIA_ID]: { attempts: 12, correct: 9 } },
            daily: {
              day: "2026-06-15",
              completions: 4,
              scoreSum: 28,
              buckets: [0, 0, 0, 0, 0, 0, 1, 2, 1, 0, 0],
            },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
      )
    );

    const snapshot = await fetchStatsSnapshot("2026-06-15");
    expect(snapshot).toEqual({
      media: { [SAMPLE_MEDIA_ID]: { attempts: 12, correct: 9 } },
      daily: {
        day: "2026-06-15",
        completions: 4,
        scoreSum: 28,
        buckets: [0, 0, 0, 0, 0, 0, 1, 2, 1, 0, 0],
      },
    });
  });
});
