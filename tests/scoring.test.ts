import { describe, expect, it } from "vitest";
import {
  formatDailyShareText,
  getDailyQuip,
  getMultiplier,
} from "../src/engine/scoring";

describe("getMultiplier", () => {
  it("returns expected streak thresholds", () => {
    expect(getMultiplier(-5)).toBe(1);
    expect(getMultiplier(0)).toBe(1);
    expect(getMultiplier(1)).toBe(1);
    expect(getMultiplier(2)).toBe(1);
    expect(getMultiplier(3)).toBe(2);
    expect(getMultiplier(5)).toBe(2);
    expect(getMultiplier(6)).toBe(3);
    expect(getMultiplier(9)).toBe(3);
    expect(getMultiplier(10)).toBe(4);
    expect(getMultiplier(25)).toBe(4);
    expect(getMultiplier(Number.NaN)).toBe(1);
  });
});

describe("getDailyQuip", () => {
  it("returns distinct non-empty quips across score bands", () => {
    const q10 = getDailyQuip(10, 10);
    const q9 = getDailyQuip(9, 10);
    const q7 = getDailyQuip(7, 10);
    const q5 = getDailyQuip(5, 10);
    const q3 = getDailyQuip(3, 10);
    const q0 = getDailyQuip(0, 10);

    const all = [q10, q9, q7, q5, q3, q0];
    for (const quip of all) {
      expect(typeof quip).toBe("string");
      expect(quip.length).toBeGreaterThan(10);
    }
    expect(new Set(all).size).toBe(6);
  });

  it("handles out-of-range inputs safely", () => {
    expect(getDailyQuip(15, 10)).toBe(getDailyQuip(10, 10));
    expect(getDailyQuip(-2, 10)).toBe(getDailyQuip(0, 10));
    expect(getDailyQuip(5, 0).length).toBeGreaterThan(0);
  });
});

describe("formatDailyShareText", () => {
  it("formats edition number, score, emoji grid, and planeguesser.com", () => {
    const answers = [true, true, false, true, true, false, true, true, true, true];
    const text = formatDailyShareText(42, answers, 8);

    expect(text).toContain("Planeguesser Daily #42 — 8/10");
    expect(text).toContain("🟩🟩🟥🟩🟩🟥🟩🟩🟩🟩");
    expect(text).toContain("planeguesser.com");
  });

  it("handles empty answers and clamps invalid numbers safely", () => {
    const text = formatDailyShareText(0, [], 99);
    expect(text).toContain("Planeguesser Daily #1 — 10/10");
    expect(text).toContain("planeguesser.com");
  });
});
