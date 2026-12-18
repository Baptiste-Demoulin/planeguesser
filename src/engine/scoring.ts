/**
 * Streak score multiplier:
 * - streak < 3  => 1x
 * - streak 3-5  => 2x
 * - streak 6-9  => 3x
 * - streak 10+  => 4x
 */
export function getMultiplier(streak: number): number {
  if (!Number.isFinite(streak) || streak < 3) return 1;
  if (streak < 6) return 2;
  if (streak < 10) return 3;
  return 4;
}

/**
 * Short aviation-themed debrief quip based on Daily Challenge accuracy.
 */
export function getDailyQuip(correctCount: number, total = 10): string {
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 10;
  const clamped = Math.max(0, Math.min(safeTotal, Number.isFinite(correctCount) ? correctCount : 0));
  const ratio = clamped / safeTotal;

  if (ratio >= 1) {
    return "Cleared direct — flawless aircraft recognition.";
  }
  if (ratio >= 0.9) {
    return "Captain-grade spotting. Barely a blip on the radar.";
  }
  if (ratio >= 0.7) {
    return "Solid flight check — you know your silhouettes.";
  }
  if (ratio >= 0.5) {
    return "Holding pattern. A quick hangar review will sharpen your eye.";
  }
  if (ratio >= 0.3) {
    return "Heavy crosswind today — check the missed aircraft below.";
  }
  return "Back to ground school. Review the hangar and fly again tomorrow.";
}

/**
 * Formats a spoiler-free shareable Daily Challenge summary referencing planeguesser.com.
 */
export function formatDailyShareText(
  dayNumber: number,
  answers: readonly boolean[],
  correctCount: number
): string {
  const safeDay = Number.isFinite(dayNumber) && dayNumber >= 1 ? Math.floor(dayNumber) : 1;
  const total = answers.length > 0 ? answers.length : 10;
  const safeCorrect = Math.max(
    0,
    Math.min(total, Number.isFinite(correctCount) ? Math.floor(correctCount) : 0)
  );
  const grid = answers.map((ok) => (ok ? "🟩" : "🟥")).join("");

  const lines = [`Planeguesser Daily #${safeDay} — ${safeCorrect}/${total}`];
  if (grid.length > 0) {
    lines.push(grid);
  }
  lines.push("planeguesser.com");
  return lines.join("\n");
}
