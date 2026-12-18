import "./styles/main.css";
import rawDataset from "./data/aircraft.json";
import {
  fetchStatsSnapshot,
  reportAnswer,
  reportDailyScore,
} from "./api/statsClient";
import { soundManager } from "./audio/soundManager";
import { mountAdaptiveAds } from "./components/adBanner";
import { createFooter, createHeader } from "./components/nav";
import {
  buildShuffledDeck,
  countDistinctAnswers,
  filterPool,
  generateChoices,
  getCorrectAnswer,
} from "./engine/deck";
import {
  getDailyDeck,
  getDailyNumber,
  getTodayUtcString,
  getYesterdayUtcString,
} from "./engine/prng";
import { formatDailyShareText, getDailyQuip } from "./engine/scoring";
import {
  classifyDifficulty,
  computeAccuracyPct,
  computeDailyAverage,
  computeDailyComparison,
} from "./engine/statsMath";
import {
  loadDailyState,
  loadDailyStreak,
  loadHighScore,
  loadLifeStats,
  recordDailyCompletion,
  saveDailyState,
  saveLifeStats,
  updateHighScore,
} from "./engine/storage";
import type {
  AircraftDataset,
  DailyState,
  DeckItem,
  Difficulty,
  FleetFilter,
  GameMode,
  MediaFilter,
  MissedItem,
} from "./types/game";
import type {
  DailyStatSummary,
  DifficultyTier,
  MediaStat,
  StatsSnapshot,
} from "./types/stats";
import { clearEl, el, externalLink, svgIcon } from "./utils/dom";

const dataset = rawDataset as unknown as AircraftDataset;

const SINGLE_MANUFACTURER_FILTERS: ReadonlySet<FleetFilter> = new Set([
  "Airbus",
  "Boeing",
  "Embraer",
  "Bombardier",
]);

const MEDIA_FILTER_OPTIONS: ReadonlyArray<{
  value: MediaFilter;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "photo", label: "Photos Only" },
  { value: "illustration", label: "Illustrations Only" },
];

const DIFFICULTY_OPTIONS: ReadonlyArray<{
  value: Difficulty;
  label: string;
}> = [
  { value: "manufacturer", label: "Manufacturer" },
  { value: "family", label: "Family" },
  { value: "model", label: "Exact Model" },
];

const FREE_MODE_OPTIONS: ReadonlyArray<{
  value: "endless" | "timed";
  label: string;
}> = [
  { value: "endless", label: "Endless" },
  { value: "timed", label: "Timed" },
];

const TIMED_DURATIONS: readonly number[] = [15, 30, 45, 60, 90];

const FLEET_OPTIONS: ReadonlyArray<{ value: FleetFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "commercial", label: "Commercial" },
  { value: "widebody", label: "Widebody" },
  { value: "narrowbody", label: "Narrowbody" },
  { value: "regional", label: "Regional" },
  { value: "cargo", label: "Cargo" },
  { value: "military", label: "Military" },
  { value: "business", label: "Business" },
  { value: "historic", label: "Historic" },
  { value: "Airbus", label: "Airbus" },
  { value: "Boeing", label: "Boeing" },
  { value: "Embraer", label: "Embraer" },
  { value: "Bombardier", label: "Bombardier" },
];

const MILESTONE_STREAKS = new Set([3, 6, 10, 15, 20, 30]);
const DAILY_ROUND_COUNT = 10;

type ScreenName = "start" | "game" | "recap";
type StartTab = "daily" | "freeplay";

interface SessionState {
  mode: GameMode;
  difficulty: Difficulty;
  mediaFilter: MediaFilter;
  fleetFilter: FleetFilter;
  timedDurationSec: number;
  dailyDate: string;
  dailyNumber: number;
  pool: DeckItem[];
  deck: DeckItem[];
  deckIndex: number;
  currentChoices: string[];
  answered: boolean;
  selectedAnswer: string | null;
  correctCount: number;
  totalAnswered: number;
  streak: number;
  bestSessionStreak: number;
  answers: boolean[];
  missed: MissedItem[];
  remainingMs: number;
  timerDeadlineMs: number;
  isNewRecord: boolean;
  recordedStats: boolean;
}

function difficultyLabel(d: Difficulty): string {
  switch (d) {
    case "manufacturer":
      return "Manufacturer";
    case "family":
      return "Family";
    case "model":
      return "Exact Model";
  }
}

function mediaFilterLabel(m: MediaFilter): string {
  switch (m) {
    case "all":
      return "All Media";
    case "photo":
      return "Photos";
    case "illustration":
      return "Illustrations";
  }
}

function formatTimer(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    return `${(clamped / 1000).toFixed(1)}s`;
  }
  const totalSec = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0
    ? `${mins}:${String(secs).padStart(2, "0")}`
    : `${secs}s`;
}

function formatUtcCountdown(): string {
  const now = new Date();
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0,
  );
  const diffSec = Math.max(0, Math.floor((nextMidnight - now.getTime()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")} UTC`;
}

function preloadImage(src: string | undefined): void {
  if (!src) return;
  const img = new Image();
  img.decoding = "async";
  img.src = src;
}

function diffPillLabel(tier: DifficultyTier): string {
  switch (tier) {
    case "hard":
      return "HARD";
    case "medium":
      return "MEDIUM";
    case "easy":
      return "EASY";
  }
}

function buildCommunityAccuracyRow(stat: MediaStat): HTMLElement | null {
  const pct = computeAccuracyPct(stat.attempts, stat.correct);
  if (pct === null) return null;

  const tier = classifyDifficulty(stat.attempts, stat.correct);
  const answerWord = stat.attempts === 1 ? "answer" : "answers";

  const meta = el("span", {
    className: "community-stat-meta",
    text: `Community: ${pct}% correct (${stat.attempts.toLocaleString()} ${answerWord})`,
  });

  const pill = tier
    ? el("span", {
        className: `diff-pill diff-pill--${tier}`,
        text: diffPillLabel(tier),
      })
    : null;

  return el("div", { className: "community-stat" }, meta, pill);
}

function buildDailyCommunityPanel(
  daily: DailyStatSummary,
  userScore: number,
): HTMLElement | null {
  if (daily.completions < 1) return null;
  const avg = computeDailyAverage(daily);
  const comparison = computeDailyComparison(daily, userScore);
  if (avg === null || comparison === null) return null;

  const clampedUserScore = Math.max(0, Math.min(10, Math.round(userScore)));
  const pilotWord = daily.completions === 1 ? "PILOT" : "PILOTS";

  const summaryMetrics = el(
    "div",
    { className: "flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs" },
    el("span", {
      className: "text-accent-amber font-semibold",
      text: `GLOBAL AVG ${avg.toFixed(1)}/10`,
    }),
    daily.completions >= 2
      ? el("span", {
          className: "text-text-primary",
          text: `BETTER THAN ${comparison.beatPct}%`,
        })
      : null,
  );

  const pilotCountEl = el("span", {
    className: "font-mono text-[11px] text-text-secondary",
    text: `${daily.completions.toLocaleString()} ${pilotWord} TODAY`,
  });

  const maxBucket = Math.max(1, ...daily.buckets);
  const chart = el("div", {
    className: "daily-dist-chart",
    attrs: {
      role: "img",
      "aria-label": `Global Daily score distribution for ${daily.completions} ${pilotWord.toLowerCase()}, average ${avg.toFixed(1)} out of 10`,
    },
  });

  for (let score = 0; score <= 10; score += 1) {
    const count = daily.buckets[score] ?? 0;
    const isUser = score === clampedUserScore;
    const heightPct =
      count > 0 ? Math.max(10, Math.round((count / maxBucket) * 100)) : 0;

    const bar = el("div", {
      className: isUser ? "daily-dist-bar is-user" : "daily-dist-bar",
    });
    bar.style.height = `${heightPct}%`;

    const countEl = el("span", {
      className: isUser ? "daily-dist-count is-user" : "daily-dist-count",
      text: count > 0 ? String(count) : "",
    });

    const labelEl = el("span", {
      className: isUser ? "daily-dist-label is-user" : "daily-dist-label",
      text: String(score),
    });

    const col = el(
      "div",
      {
        className: "daily-dist-col",
        title: `${score}/10: ${count} ${count === 1 ? "pilot" : "pilots"}${isUser ? " (Your score)" : ""}`,
      },
      el("div", { className: "daily-dist-bar-wrap" }, countEl, bar),
      labelEl,
    );

    chart.appendChild(col);
  }

  return el(
    "section",
    {
      className: "daily-community-panel mt-5",
      attrs: { "aria-label": "Global Daily Comparison" },
    },
    el("div", {
      className: "efb-label",
      text: "Global Daily Comparison",
    }),
    el(
      "div",
      { className: "daily-community-summary" },
      summaryMetrics,
      pilotCountEl,
    ),
    chart,
  );
}

function initGameApp(): void {
  const root = document.getElementById("app");
  if (!root) return;

  // App UI state
  let currentScreen: ScreenName = "start";
  let startTab: StartTab = "daily";
  let freeMediaFilter: MediaFilter = "all";
  let freeDifficulty: Difficulty = "model";
  let freeMode: "endless" | "timed" = "endless";
  let freeTimedSec = 60;
  let freeFleetFilter: FleetFilter = "all";

  let session: SessionState | null = null;
  let quitModalOpen = false;
  let roundToken = 0;
  let lastAnswerViaPointer = false;
  let hoverLocked = false;
  let removeHoverUnlockListener: (() => void) | null = null;

  // Anonymous aggregate stats cache (degrades silently when /api/stats is unavailable)
  let statsAvailable = false;
  const statsSnapshot: StatsSnapshot = { media: {}, daily: null };
  const dailyReportInFlight = new Set<string>();
  let liveCommunityHost: HTMLElement | null = null;
  let liveCommunityMediaId: string | null = null;
  let liveDailyCommunityHost: HTMLElement | null = null;
  let liveDailyCommunityDate: string | null = null;
  let liveDailyCommunityScore = 0;

  function renderLiveCommunityHost(): void {
    if (!liveCommunityHost || !liveCommunityMediaId) return;
    clearEl(liveCommunityHost);
    if (!statsAvailable) return;
    const stat = statsSnapshot.media[liveCommunityMediaId];
    if (!stat || stat.attempts < 1) return;
    const row = buildCommunityAccuracyRow(stat);
    if (row) {
      liveCommunityHost.appendChild(row);
    }
  }

  function renderLiveDailyCommunityHost(): void {
    if (!liveDailyCommunityHost || !liveDailyCommunityDate) return;
    clearEl(liveDailyCommunityHost);
    if (!statsAvailable || !statsSnapshot.daily) return;
    if (statsSnapshot.daily.day !== liveDailyCommunityDate) return;
    if (statsSnapshot.daily.completions < 1) return;
    const panel = buildDailyCommunityPanel(
      statsSnapshot.daily,
      liveDailyCommunityScore,
    );
    if (panel) {
      liveDailyCommunityHost.appendChild(panel);
    }
  }

  // Fetch initial anonymous stats in background without blocking UI
  void fetchStatsSnapshot(getTodayUtcString()).then((snap) => {
    if (!snap) return;
    statsAvailable = true;
    for (const [id, remoteStat] of Object.entries(snap.media)) {
      const existing = statsSnapshot.media[id];
      if (!existing || remoteStat.attempts >= existing.attempts) {
        statsSnapshot.media[id] = remoteStat;
      }
    }
    if (snap.daily) {
      if (
        !statsSnapshot.daily ||
        statsSnapshot.daily.day !== snap.daily.day ||
        snap.daily.completions >= statsSnapshot.daily.completions
      ) {
        statsSnapshot.daily = snap.daily;
      }
    }
    if (currentScreen === "game") {
      renderLiveCommunityHost();
    } else if (currentScreen === "recap") {
      renderLiveDailyCommunityHost();
    }
  });

  // Timer handles (always cleared centrally to prevent race conditions)
  let timedIntervalId: number | null = null;
  let autoAdvanceTimeoutId: number | null = null;
  let slowLoadTimeoutId: number | null = null;
  let countdownIntervalId: number | null = null;

  function blurActiveElement(): void {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function clearHoverUnlockListener(): void {
    if (removeHoverUnlockListener) {
      removeHoverUnlockListener();
      removeHoverUnlockListener = null;
    }
  }

  function clearGameTimers(): void {
    if (timedIntervalId !== null) {
      window.clearInterval(timedIntervalId);
      timedIntervalId = null;
    }
    if (autoAdvanceTimeoutId !== null) {
      window.clearTimeout(autoAdvanceTimeoutId);
      autoAdvanceTimeoutId = null;
    }
    if (slowLoadTimeoutId !== null) {
      window.clearTimeout(slowLoadTimeoutId);
      slowLoadTimeoutId = null;
    }
    clearHoverUnlockListener();
  }

  function clearCountdownTimer(): void {
    if (countdownIntervalId !== null) {
      window.clearInterval(countdownIntervalId);
      countdownIntervalId = null;
    }
  }

  function clearAllTimers(): void {
    clearGameTimers();
    clearCountdownTimer();
  }

  // Root shell layout
  const shell = el("div", { className: "efb-shell" });

  const handleReturnHome = (): void => {
    if (currentScreen === "game" && session) {
      if (session.mode === "daily") {
        openQuitModal();
        return;
      }
      clearAllTimers();
      session = null;
      currentScreen = "start";
      renderScreen();
      return;
    }
    if (currentScreen === "recap") {
      clearAllTimers();
      session = null;
      currentScreen = "start";
      renderScreen();
    }
  };

  const header = createHeader({
    active: "play",
    soundEnabled: soundManager.isEnabled(),
    onToggleSound: () => soundManager.toggle(),
    onLogoClick: handleReturnHome,
  });

  const mainCol = el("div", { className: "efb-main-col" });
  const sideAdSlot = el("aside", {
    className: "ad-slot ad-slot--desktop-rail",
    attrs: { "aria-label": "Advertisement" },
  });
  const bottomAdSlot = el("aside", {
    className: "ad-slot ad-slot--horizontal",
    attrs: { "aria-label": "Advertisement" },
  });

  const workspace = el(
    "main",
    { className: "efb-workspace" },
    mainCol,
    sideAdSlot,
    bottomAdSlot,
  );

  const footer = createFooter();

  // Accessible Quit Daily Confirmation Modal
  const quitModalTitleId = "quit-daily-modal-title";
  const quitCancelBtn = el("button", {
    className: "btn btn-secondary",
    text: "Keep Playing",
    attrs: { type: "button" },
    on: { click: () => closeQuitModal() },
  });
  const quitConfirmBtn = el("button", {
    className: "btn btn-danger",
    text: "Exit to Menu",
    attrs: { type: "button" },
    on: {
      click: () => {
        closeQuitModal();
        clearAllTimers();
        session = null;
        currentScreen = "start";
        renderScreen();
      },
    },
  });

  const quitModal = el(
    "div",
    {
      className: "modal-backdrop",
      attrs: {
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": quitModalTitleId,
        hidden: true,
      },
      on: {
        click: (ev) => {
          if (ev.target === quitModal) closeQuitModal();
        },
      },
    },
    el(
      "div",
      { className: "modal-dialog" },
      el("div", {
        className: "efb-label text-accent-amber mb-1",
        text: "DAILY CHALLENGE IN PROGRESS",
      }),
      el("h2", {
        id: quitModalTitleId,
        className: "text-lg font-bold text-text-primary",
        text: "Leave today's Daily Challenge?",
      }),
      el("p", {
        className: "text-sm text-text-secondary mt-2 leading-relaxed",
        text: "Your completed rounds are saved locally — you can resume right where you left off anytime before 00:00 UTC.",
      }),
      el(
        "div",
        { className: "flex items-center justify-end gap-2 mt-5" },
        quitCancelBtn,
        quitConfirmBtn,
      ),
    ),
  );

  function openQuitModal(): void {
    quitModalOpen = true;
    quitModal.hidden = false;
    requestAnimationFrame(() => quitCancelBtn.focus());
  }

  function closeQuitModal(): void {
    quitModalOpen = false;
    quitModal.hidden = true;
  }

  shell.appendChild(header.element);
  shell.appendChild(workspace);
  shell.appendChild(footer);
  shell.appendChild(quitModal);

  clearEl(root);
  root.appendChild(shell);

  mountAdaptiveAds(workspace, sideAdSlot, bottomAdSlot);

  // =========================================================================
  // START SCREEN
  // =========================================================================

  function getActiveDailyStreakCount(): number {
    const streak = loadDailyStreak();
    if (streak.current <= 0 || !streak.lastDate) return 0;
    const today = getTodayUtcString();
    const yesterday = getYesterdayUtcString();
    if (streak.lastDate === today || streak.lastDate === yesterday) {
      return streak.current;
    }
    return 0;
  }

  function startDailyChallenge(): void {
    soundManager.unlock();
    clearAllTimers();

    const todayStr = getTodayUtcString();
    const dailyNum = getDailyNumber();
    const dailyDeck = getDailyDeck(dataset, todayStr, DAILY_ROUND_COUNT);
    const fullPool = filterPool(dataset, "all", "all");

    const saved = loadDailyState(todayStr);

    if (saved && saved.completed) {
      // Open Recap directly with today's saved completed Daily Challenge
      session = {
        mode: "daily",
        difficulty: "model",
        mediaFilter: "all",
        fleetFilter: "all",
        timedDurationSec: 0,
        dailyDate: todayStr,
        dailyNumber: dailyNum,
        pool: fullPool,
        deck: dailyDeck,
        deckIndex: dailyDeck.length,
        currentChoices: [],
        answered: true,
        selectedAnswer: null,
        correctCount: saved.correctCount,
        totalAnswered: saved.answers.length,
        streak: 0,
        bestSessionStreak: 0,
        answers: saved.answers.slice(),
        missed: saved.missed.slice(),
        remainingMs: 0,
        timerDeadlineMs: 0,
        isNewRecord: false,
        recordedStats: true,
      };
      currentScreen = "recap";
      renderScreen();
      return;
    }

    const startIndex = saved
      ? Math.min(saved.answers.length, dailyDeck.length)
      : 0;
    const prevAnswers = saved ? saved.answers.slice() : [];
    const prevMissed = saved ? saved.missed.slice() : [];
    const prevCorrect = saved ? saved.correctCount : 0;

    // Reconstruct current trailing streak from saved answers
    let trailingStreak = 0;
    let bestSessionStreak = 0;
    let running = 0;
    for (const ok of prevAnswers) {
      if (ok) {
        running += 1;
        if (running > bestSessionStreak) bestSessionStreak = running;
      } else {
        running = 0;
      }
    }
    trailingStreak = running;

    session = {
      mode: "daily",
      difficulty: "model",
      mediaFilter: "all",
      fleetFilter: "all",
      timedDurationSec: 0,
      dailyDate: todayStr,
      dailyNumber: dailyNum,
      pool: fullPool,
      deck: dailyDeck,
      deckIndex: startIndex,
      currentChoices: [],
      answered: false,
      selectedAnswer: null,
      correctCount: prevCorrect,
      totalAnswered: prevAnswers.length,
      streak: trailingStreak,
      bestSessionStreak,
      answers: prevAnswers,
      missed: prevMissed,
      remainingMs: 0,
      timerDeadlineMs: 0,
      isNewRecord: false,
      recordedStats: false,
    };

    currentScreen = "game";
    prepareCurrentRound();
    renderScreen();
  }

  function startFreePlay(): void {
    soundManager.unlock();
    clearAllTimers();

    const pool = filterPool(dataset, freeMediaFilter, freeFleetFilter);
    if (countDistinctAnswers(pool, freeDifficulty) < 4) return;

    const deck = buildShuffledDeck(pool);
    const durationMs = freeMode === "timed" ? freeTimedSec * 1000 : 0;

    session = {
      mode: freeMode,
      difficulty: freeDifficulty,
      mediaFilter: freeMediaFilter,
      fleetFilter: freeFleetFilter,
      timedDurationSec: freeTimedSec,
      dailyDate: getTodayUtcString(),
      dailyNumber: getDailyNumber(),
      pool,
      deck,
      deckIndex: 0,
      currentChoices: [],
      answered: false,
      selectedAnswer: null,
      correctCount: 0,
      totalAnswered: 0,
      streak: 0,
      bestSessionStreak: 0,
      answers: [],
      missed: [],
      remainingMs: durationMs,
      timerDeadlineMs:
        freeMode === "timed" ? performance.now() + durationMs : 0,
      isNewRecord: false,
      recordedStats: false,
    };

    currentScreen = "game";
    prepareCurrentRound();
    renderScreen();

    if (freeMode === "timed") {
      startTimedClock();
    }
  }

  function renderStartScreen(): HTMLElement {
    const todayStr = getTodayUtcString();
    const dailyNum = getDailyNumber();
    const dailyState = loadDailyState(todayStr);
    const activeStreak = getActiveDailyStreakCount();
    const lifeStats = loadLifeStats();
    const bestEndless = loadHighScore("endless");
    const bestTimed = loadHighScore("timed");

    const accuracyText =
      lifeStats.totalAnswered > 0
        ? `${Math.round((lifeStats.totalCorrect / lifeStats.totalAnswered) * 100)}%`
        : "—";

    const bestRunText =
      Math.max(lifeStats.bestStreak, bestEndless) > 0
        ? `${Math.max(lifeStats.bestStreak, bestEndless)}`
        : "—";

    const photoCount = dataset.media.filter((m) => m.kind === "photo").length;
    const illusCount = dataset.media.filter(
      (m) => m.kind === "illustration",
    ).length;

    // Segmented Tab Control
    const tabBar = el(
      "div",
      {
        className: "segmented-tabs mb-5",
        attrs: { role: "tablist", "aria-label": "Game mode selection" },
      },
      el(
        "button",
        {
          className:
            startTab === "daily" ? "segmented-tab is-active" : "segmented-tab",
          attrs: {
            type: "button",
            role: "tab",
            "aria-selected": String(startTab === "daily"),
          },
          on: {
            click: () => {
              if (startTab !== "daily") {
                startTab = "daily";
                renderScreen();
              }
            },
          },
        },
        "Daily Challenge",
        dailyState?.completed
          ? el("span", {
              className: "badge badge-ok",
              text: `${dailyState.correctCount}/${dailyState.answers.length}`,
            })
          : el("span", {
              className: "badge badge-amber",
              text: `#${dailyNum}`,
            }),
      ),
      el("button", {
        className:
          startTab === "freeplay"
            ? "segmented-tab is-active"
            : "segmented-tab",
        text: "Free Play",
        attrs: {
          type: "button",
          role: "tab",
          "aria-selected": String(startTab === "freeplay"),
        },
        on: {
          click: () => {
            if (startTab !== "freeplay") {
              startTab = "freeplay";
              renderScreen();
            }
          },
        },
      }),
    );

    const container = el("div", { className: "space-y-5" });
    container.appendChild(tabBar);

    if (startTab === "daily") {
      const isCompleted = Boolean(dailyState?.completed);
      const isInProgress = Boolean(
        dailyState && !dailyState.completed && dailyState.answers.length > 0,
      );

      let statusBadge: HTMLElement;
      if (isCompleted && dailyState) {
        statusBadge = el("span", {
          className: "badge badge-ok",
          text: `COMPLETED · ${dailyState.correctCount}/${dailyState.answers.length}`,
        });
      } else if (isInProgress && dailyState) {
        statusBadge = el("span", {
          className: "badge badge-amber",
          text: `IN PROGRESS · ${dailyState.answers.length}/${DAILY_ROUND_COUNT}`,
        });
      } else {
        statusBadge = el("span", {
          className: "badge badge-blue",
          text: "READY FOR DEPARTURE",
        });
      }

      const streakBadge = el(
        "span",
        {
          className:
            activeStreak > 0 ? "badge badge-amber" : "badge",
        },
        svgIcon("flame", 12),
        activeStreak > 0
          ? `${activeStreak}-day streak`
          : "No active streak",
      );

      const ctaLabel = isCompleted
        ? "View Today's Results"
        : isInProgress
          ? "Resume Daily Challenge"
          : "Play Daily Challenge";

      const dailyCard = el(
        "section",
        { className: "efb-panel p-5 sm:p-6" },
        el(
          "div",
          {
            className:
              "flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-border-subtle",
          },
          el(
            "div",
            { className: "flex items-center gap-2" },
            el("span", {
              className: "font-mono text-xs font-semibold text-accent-amber",
              text: `DAILY #${dailyNum}`,
            }),
            el("span", {
              className: "font-mono text-xs text-text-muted",
              text: `${todayStr} UTC`,
            }),
          ),
          el(
            "div",
            { className: "flex flex-wrap items-center gap-2" },
            statusBadge,
            streakBadge,
          ),
        ),
        el(
          "div",
          { className: "py-5" },
          el("h1", {
            className:
              "text-xl sm:text-2xl font-bold text-text-primary tracking-tight",
            text: "Today's Aircraft Identification Check",
          }),
          el("p", {
            className: "text-sm text-text-secondary mt-1.5 max-w-xl leading-relaxed",
            text: "Identify 10 aircraft by exact model using real aviation photography and uniform technical drawings. Every pilot worldwide gets the exact same sequence each UTC day.",
          }),
          el(
            "div",
            {
              className:
                "flex flex-wrap items-center gap-2 mt-4 font-mono text-[11px] text-text-secondary",
            },
            el("span", { className: "badge", text: "10 AIRCRAFT" }),
            el("span", { className: "badge", text: "EXACT MODEL" }),
            el("span", { className: "badge", text: "PHOTOS + DRAWINGS" }),
          ),
        ),
        el(
          "div",
          {
            className:
              "flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-2",
          },
          el(
            "button",
            {
              className: "btn btn-primary btn-lg flex-1 sm:flex-none sm:min-w-[240px]",
              attrs: { type: "button" },
              on: { click: () => startDailyChallenge() },
            },
            ctaLabel,
            svgIcon("arrowRight", 16),
          ),
          el("button", {
            className: "btn btn-secondary btn-lg",
            text: "Configure Free Play",
            attrs: { type: "button" },
            on: {
              click: () => {
                startTab = "freeplay";
                renderScreen();
              },
            },
          }),
        ),
      );

      // 4 compact monospace stat tiles
      const statsGrid = el(
        "section",
        {
          className: "grid grid-cols-2 sm:grid-cols-4 gap-3",
          attrs: { "aria-label": "Flight statistics" },
        },
        el(
          "div",
          { className: "stat-tile" },
          el("span", { className: "telemetry-label", text: "Daily Streak" }),
          el("span", {
            className: "font-mono text-xl font-bold text-accent-amber",
            text: `${activeStreak}d`,
          }),
        ),
        el(
          "div",
          { className: "stat-tile" },
          el("span", { className: "telemetry-label", text: "Accuracy" }),
          el("span", {
            className: "font-mono text-xl font-bold text-text-primary",
            text: accuracyText,
          }),
        ),
        el(
          "div",
          { className: "stat-tile" },
          el("span", { className: "telemetry-label", text: "Best Run" }),
          el("span", {
            className: "font-mono text-xl font-bold text-text-primary",
            text: bestRunText,
          }),
        ),
        el(
          "div",
          { className: "stat-tile" },
          el("span", { className: "telemetry-label", text: "Catalog" }),
          el("span", {
            className: "font-mono text-lg font-bold text-accent-blue",
            text: `${dataset.aircraft.length} / ${dataset.media.length}`,
            title: `${dataset.aircraft.length} aircraft models · ${photoCount} photos · ${illusCount} illustrations`,
          }),
        ),
      );

      container.appendChild(dailyCard);
      container.appendChild(statsGrid);
    } else {
      // Free Play tab
      if (
        freeDifficulty === "manufacturer" &&
        SINGLE_MANUFACTURER_FILTERS.has(freeFleetFilter)
      ) {
        freeFleetFilter = "all";
      }

      const pool = filterPool(dataset, freeMediaFilter, freeFleetFilter);
      const distinctAircraft = new Set(pool.map((p) => p.aircraft.id)).size;
      const distinctAnswers = countDistinctAnswers(pool, freeDifficulty);
      const canStart = distinctAnswers >= 4;

      // Media Mode section (prominent)
      const mediaGroup = el(
        "div",
        { className: "pill-group" },
        ...MEDIA_FILTER_OPTIONS.map((opt) => {
          const isActive = freeMediaFilter === opt.value;
          const countHint =
            opt.value === "photo"
              ? ` (${photoCount})`
              : opt.value === "illustration"
                ? ` (${illusCount})`
                : ` (${dataset.media.length})`;
          return el("button", {
            className: isActive ? "filter-pill is-active" : "filter-pill",
            text: `${opt.label}${countHint}`,
            attrs: { type: "button", "aria-pressed": String(isActive) },
            on: {
              click: () => {
                freeMediaFilter = opt.value;
                renderScreen();
              },
            },
          });
        }),
      );

      // Guess By section
      const diffGroup = el(
        "div",
        { className: "pill-group" },
        ...DIFFICULTY_OPTIONS.map((opt) => {
          const isActive = freeDifficulty === opt.value;
          return el("button", {
            className: isActive ? "filter-pill is-active" : "filter-pill",
            text: opt.label,
            attrs: { type: "button", "aria-pressed": String(isActive) },
            on: {
              click: () => {
                freeDifficulty = opt.value;
                if (
                  freeDifficulty === "manufacturer" &&
                  SINGLE_MANUFACTURER_FILTERS.has(freeFleetFilter)
                ) {
                  freeFleetFilter = "all";
                }
                renderScreen();
              },
            },
          });
        }),
      );

      // Mode + Timed Duration section
      const modeGroup = el(
        "div",
        { className: "pill-group" },
        ...FREE_MODE_OPTIONS.map((opt) => {
          const isActive = freeMode === opt.value;
          return el("button", {
            className: isActive ? "filter-pill is-active" : "filter-pill",
            text: opt.label,
            attrs: { type: "button", "aria-pressed": String(isActive) },
            on: {
              click: () => {
                freeMode = opt.value;
                renderScreen();
              },
            },
          });
        }),
      );

      const durationRow =
        freeMode === "timed"
          ? el(
              "div",
              { className: "mt-2.5 flex flex-wrap items-center gap-2" },
              el("span", {
                className: "font-mono text-[11px] uppercase text-text-muted",
                text: "Clock:",
              }),
              el(
                "div",
                { className: "pill-group" },
                ...TIMED_DURATIONS.map((sec) => {
                  const isActive = freeTimedSec === sec;
                  return el("button", {
                    className: isActive
                      ? "filter-pill is-active font-mono"
                      : "filter-pill font-mono",
                    text: `${sec}s`,
                    attrs: { type: "button", "aria-pressed": String(isActive) },
                    on: {
                      click: () => {
                        freeTimedSec = sec;
                        renderScreen();
                      },
                    },
                  });
                }),
              ),
            )
          : null;

      // Fleet Filter pills (hide single-manufacturer filters when Guess By = Manufacturer)
      const visibleFleetOptions =
        freeDifficulty === "manufacturer"
          ? FLEET_OPTIONS.filter(
              (o) => !SINGLE_MANUFACTURER_FILTERS.has(o.value),
            )
          : FLEET_OPTIONS;

      const fleetGroup = el(
        "div",
        { className: "pill-group" },
        ...visibleFleetOptions.map((opt) => {
          const isActive = freeFleetFilter === opt.value;
          return el("button", {
            className: isActive ? "filter-pill is-active" : "filter-pill",
            text: opt.label,
            attrs: { type: "button", "aria-pressed": String(isActive) },
            on: {
              click: () => {
                freeFleetFilter = opt.value;
                renderScreen();
              },
            },
          });
        }),
      );

      // Pool readout & Start CTA
      const poolStatus = canStart
        ? el("div", {
            className: "font-mono text-xs text-accent-blue",
            text: `${pool.length} images · ${distinctAircraft} aircraft ready (${distinctAnswers} distinct ${difficultyLabel(freeDifficulty).toLowerCase()}s)`,
          })
        : el("div", {
            className: "font-mono text-xs text-status-err",
            text: `Not enough aircraft for 4 choices (${distinctAnswers} distinct ${difficultyLabel(freeDifficulty).toLowerCase()}s in ${pool.length} images). Broaden your filters.`,
          });

      const bestBadge =
        freeMode === "timed"
          ? el("span", {
              className: "font-mono text-xs text-text-secondary",
              text: `Best Timed: ${bestTimed} correct`,
            })
          : el("span", {
              className: "font-mono text-xs text-text-secondary",
              text: `Best Endless: ${bestEndless} correct`,
            });

      const startBtnLabel =
        freeMode === "timed"
          ? `Start ${freeTimedSec}s Timed Run`
          : "Start Endless Session";

      const configPanel = el(
        "section",
        { className: "efb-panel p-5 sm:p-6 space-y-5" },
        // Media Mode
        el(
          "div",
          undefined,
          el("div", {
            className: "efb-label mb-2 flex items-center gap-2",
            text: "Media Mode",
          }),
          mediaGroup,
        ),
        el("hr", { className: "efb-divider" }),
        // Guess By & Mode side by side on sm+
        el(
          "div",
          { className: "grid grid-cols-1 sm:grid-cols-2 gap-5" },
          el(
            "div",
            undefined,
            el("div", { className: "efb-label mb-2", text: "Guess By" }),
            diffGroup,
          ),
          el(
            "div",
            undefined,
            el("div", { className: "efb-label mb-2", text: "Mode" }),
            modeGroup,
            durationRow,
          ),
        ),
        el("hr", { className: "efb-divider" }),
        // Fleet Filter
        el(
          "div",
          undefined,
          el(
            "div",
            { className: "flex items-center justify-between gap-2 mb-2" },
            el("span", { className: "efb-label", text: "Fleet Filter" }),
            freeFleetFilter !== "all"
              ? el("button", {
                  className:
                    "font-mono text-[11px] text-accent-amber hover:underline cursor-pointer",
                  text: "Reset",
                  attrs: { type: "button" },
                  on: {
                    click: () => {
                      freeFleetFilter = "all";
                      renderScreen();
                    },
                  },
                })
              : null,
          ),
          fleetGroup,
        ),
        el("hr", { className: "efb-divider" }),
        // Footer bar: pool readout + start button
        el(
          "div",
          {
            className:
              "flex flex-col sm:flex-row sm:items-center justify-between gap-4",
          },
          el("div", { className: "space-y-1" }, poolStatus, bestBadge),
          el(
            "button",
            {
              className:
                "btn btn-primary btn-lg shrink-0 sm:min-w-[220px]",
              attrs: { type: "button", disabled: !canStart },
              on: { click: () => startFreePlay() },
            },
            startBtnLabel,
            svgIcon("arrowRight", 16),
          ),
        ),
      );

      container.appendChild(configPanel);
    }

    return container;
  }

  // =========================================================================
  // GAMEPLAY ENGINE & SCREEN
  // =========================================================================

  let timerValueNode: HTMLElement | null = null;
  let timerProgressNode: HTMLElement | null = null;

  function getCurrentDeckItem(): DeckItem | undefined {
    if (!session) return undefined;
    return session.deck[session.deckIndex];
  }

  function prepareCurrentRound(): void {
    if (!session) return;

    // Reshuffle endless/timed deck seamlessly when exhausted
    if (session.mode !== "daily" && session.deckIndex >= session.deck.length) {
      session.deck = buildShuffledDeck(session.pool);
      session.deckIndex = 0;
    }

    const current = getCurrentDeckItem();
    if (!current) {
      finishSession();
      return;
    }

    session.answered = false;
    session.selectedAnswer = null;
    session.currentChoices = generateChoices(
      current.aircraft,
      session.pool,
      session.difficulty,
    );

    // Silent background preloading of the next round's image
    const nextItem = session.deck[session.deckIndex + 1];
    if (nextItem) {
      preloadImage(nextItem.media.src);
    }
  }

  function startTimedClock(): void {
    if (!session || session.mode !== "timed") return;
    if (timedIntervalId !== null) {
      window.clearInterval(timedIntervalId);
    }

    timedIntervalId = window.setInterval(() => {
      if (!session || currentScreen !== "game" || session.mode !== "timed") {
        clearGameTimers();
        return;
      }

      const now = performance.now();
      session.remainingMs = Math.max(0, session.timerDeadlineMs - now);

      if (timerValueNode) {
        timerValueNode.textContent = formatTimer(session.remainingMs);
        timerValueNode.classList.toggle(
          "text-status-err",
          session.remainingMs <= 5_000,
        );
        timerValueNode.classList.toggle(
          "text-accent-amber",
          session.remainingMs > 5_000 && session.remainingMs <= 15_000,
        );
      }

      if (timerProgressNode) {
        const totalMs = session.timedDurationSec * 1000;
        const pct = totalMs > 0 ? (session.remainingMs / totalMs) * 100 : 0;
        timerProgressNode.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        timerProgressNode.classList.toggle("is-danger", pct <= 15);
        timerProgressNode.classList.toggle("is-amber", pct > 15 && pct <= 35);
      }

      if (session.remainingMs <= 0) {
        finishSession();
      }
    }, 100);
  }

  function submitAnswer(choice: string, viaPointer: boolean): void {
    if (!session || currentScreen !== "game" || session.answered) return;
    const current = getCurrentDeckItem();
    if (!current) return;

    lastAnswerViaPointer = viaPointer;
    blurActiveElement();

    soundManager.unlock();
    if (autoAdvanceTimeoutId !== null) {
      window.clearTimeout(autoAdvanceTimeoutId);
      autoAdvanceTimeoutId = null;
    }

    const correctAnswer = getCorrectAnswer(
      current.aircraft,
      session.difficulty,
    );
    const isCorrect = choice === correctAnswer;

    session.answered = true;
    session.selectedAnswer = choice;
    session.totalAnswered += 1;
    session.answers.push(isCorrect);

    if (isCorrect) {
      session.correctCount += 1;
      session.streak += 1;
      if (session.streak > session.bestSessionStreak) {
        session.bestSessionStreak = session.streak;
      }
      if (MILESTONE_STREAKS.has(session.streak)) {
        soundManager.play("milestone");
      } else {
        soundManager.play("correct");
      }
    } else {
      session.streak = 0;
      session.missed.push({
        aircraftId: current.aircraft.id,
        mediaSrc: current.media.src,
        mediaKind: current.media.kind,
        correctAnswer,
        userAnswer: choice,
        model: current.aircraft.model,
        manufacturer: current.aircraft.manufacturer,
      });
      soundManager.play("wrong");
    }

    // Update lifetime stats incrementally so progress is never lost
    const stats = loadLifeStats();
    stats.totalAnswered += 1;
    if (isCorrect) stats.totalCorrect += 1;
    if (session.streak > stats.bestStreak) {
      stats.bestStreak = session.streak;
    }
    saveLifeStats(stats);

    // Update high scores live in Endless / Timed
    if (session.mode === "endless") {
      const res = updateHighScore("endless", session.correctCount);
      if (res.isNewRecord) session.isNewRecord = true;
    } else if (session.mode === "timed") {
      const res = updateHighScore("timed", session.correctCount);
      if (res.isNewRecord) session.isNewRecord = true;
    }

    // Optimistically update local media stats if backend is already confirmed live,
    // and always fire anonymous POST /api/stats/answer asynchronously.
    const mediaId = current.media.id;
    if (statsAvailable) {
      const prev = statsSnapshot.media[mediaId] ?? { attempts: 0, correct: 0 };
      statsSnapshot.media[mediaId] = {
        attempts: prev.attempts + 1,
        correct: prev.correct + (isCorrect ? 1 : 0),
      };
    }

    void reportAnswer(mediaId, isCorrect).then((serverStat) => {
      if (!serverStat) return;
      statsAvailable = true;
      statsSnapshot.media[mediaId] = serverStat;
      if (
        currentScreen === "game" &&
        session?.answered &&
        liveCommunityMediaId === mediaId
      ) {
        renderLiveCommunityHost();
      }
    });

    // Save Daily Challenge state after every round
    if (session.mode === "daily") {
      const completed = session.deckIndex + 1 >= session.deck.length;
      const existingDaily = loadDailyState(session.dailyDate);
      const alreadyReported = Boolean(existingDaily?.reported);
      const dailyDate = session.dailyDate;
      const finalScore = session.correctCount;

      const dailySnapshot: DailyState = {
        date: dailyDate,
        answers: session.answers.slice(),
        correctCount: finalScore,
        missed: session.missed.slice(),
        completed,
        reported: alreadyReported,
      };
      saveDailyState(dailySnapshot);

      if (completed) {
        recordDailyCompletion(dailyDate, getYesterdayUtcString());

        if (!alreadyReported && !dailyReportInFlight.has(dailyDate)) {
          dailyReportInFlight.add(dailyDate);
          void reportDailyScore(dailyDate, finalScore)
            .then((summary) => {
              if (!summary) return;
              statsAvailable = true;
              statsSnapshot.daily = summary;
              const latest = loadDailyState(dailyDate);
              if (latest) {
                saveDailyState({ ...latest, reported: true });
              }
              if (
                currentScreen === "recap" &&
                liveDailyCommunityDate === dailyDate
              ) {
                renderLiveDailyCommunityHost();
              }
            })
            .finally(() => {
              dailyReportInFlight.delete(dailyDate);
            });
        }
      }
    }

    renderScreen();

    // Uniform auto-advance across ALL modes (Daily, Endless, Timed):
    // - Correct: auto-advance after exactly 1000ms (can also skip immediately with Next / Enter / Space).
    // - Wrong: NEVER auto-advance; stay on feedback + mini-card until player advances manually.
    if (isCorrect) {
      autoAdvanceTimeoutId = window.setTimeout(() => {
        advanceToNextRound();
      }, 1000);
    }
  }

  function advanceToNextRound(): void {
    if (!session || currentScreen !== "game") return;
    if (autoAdvanceTimeoutId !== null) {
      window.clearTimeout(autoAdvanceTimeoutId);
      autoAdvanceTimeoutId = null;
    }

    blurActiveElement();
    hoverLocked = lastAnswerViaPointer;
    lastAnswerViaPointer = false;

    session.deckIndex += 1;

    if (session.mode === "daily" && session.deckIndex >= session.deck.length) {
      finishSession();
      return;
    }

    prepareCurrentRound();
    renderScreen();
  }

  function finishSession(): void {
    clearGameTimers();
    if (!session) return;

    if (!session.recordedStats && session.totalAnswered > 0) {
      const stats = loadLifeStats();
      stats.gamesPlayed += 1;
      saveLifeStats(stats);
      session.recordedStats = true;
    }

    if (session.mode === "endless") {
      const res = updateHighScore("endless", session.correctCount);
      if (res.isNewRecord) session.isNewRecord = true;
    } else if (session.mode === "timed") {
      const res = updateHighScore("timed", session.correctCount);
      if (res.isNewRecord) session.isNewRecord = true;
    }

    const ratio =
      session.totalAnswered > 0
        ? session.correctCount / session.totalAnswered
        : 0;
    soundManager.play(ratio >= 0.6 ? "gameEndGood" : "gameEndBad");

    currentScreen = "recap";
    renderScreen();
  }

  function renderGameScreen(): HTMLElement {
    if (!session) return renderStartScreen();
    const activeSession = session;
    const current = getCurrentDeckItem();
    if (!current) return renderRecapScreen();

    // Clear stale slow-load timer before building the new frame
    if (slowLoadTimeoutId !== null) {
      window.clearTimeout(slowLoadTimeoutId);
      slowLoadTimeoutId = null;
    }

    const myRoundToken = ++roundToken;
    const correctAnswer = getCorrectAnswer(
      current.aircraft,
      activeSession.difficulty,
    );

    if (!activeSession.answered) {
      blurActiveElement();
    }

    const bestScore =
      activeSession.mode === "timed"
        ? loadHighScore("timed")
        : activeSession.mode === "endless"
          ? loadHighScore("endless")
          : 0;

    // Mode descriptor strip + Quit button
    const modeTag =
      activeSession.mode === "daily"
        ? `DAILY #${activeSession.dailyNumber} · EXACT MODEL`
        : `${activeSession.mode.toUpperCase()} · ${mediaFilterLabel(activeSession.mediaFilter).toUpperCase()} · ${difficultyLabel(activeSession.difficulty).toUpperCase()}`;

    const quitBtn = el("button", {
      className: "btn btn-ghost btn-sm font-mono text-xs",
      text:
        activeSession.mode === "daily"
          ? activeSession.answered &&
            activeSession.deckIndex + 1 >= activeSession.deck.length
            ? "View Results"
            : "Quit Daily"
          : "End Run",
      attrs: { type: "button" },
      on: {
        click: () => {
          if (activeSession.mode === "daily") {
            if (
              activeSession.answered &&
              activeSession.deckIndex + 1 >= activeSession.deck.length
            ) {
              finishSession();
            } else {
              openQuitModal();
            }
          } else if (activeSession.totalAnswered > 0) {
            finishSession();
          } else {
            clearAllTimers();
            session = null;
            currentScreen = "start";
            renderScreen();
          }
        },
      },
    });

    const topMeta = el(
      "div",
      { className: "flex items-center justify-between gap-2 mb-2.5" },
      el("span", { className: "efb-label text-accent-blue", text: modeTag }),
      quitBtn,
    );

    // Telemetry Bar
    const telemetryLeft = el("div", { className: "telemetry-group" });

    if (activeSession.mode === "daily") {
      telemetryLeft.appendChild(
        el(
          "div",
          { className: "telemetry-item" },
          el("span", { className: "telemetry-label", text: "Round" }),
          el("span", {
            className: "telemetry-value",
            text: `${Math.min(activeSession.deckIndex + 1, activeSession.deck.length)}/${activeSession.deck.length}`,
          }),
        ),
      );
    }

    telemetryLeft.appendChild(
      el(
        "div",
        { className: "telemetry-item" },
        el("span", { className: "telemetry-label", text: "Score" }),
        el("span", {
          className: "telemetry-value",
          text: `${activeSession.correctCount}/${activeSession.totalAnswered}`,
        }),
      ),
    );

    if (activeSession.mode !== "daily") {
      telemetryLeft.appendChild(
        el(
          "div",
          { className: "telemetry-item" },
          el("span", { className: "telemetry-label", text: "Best" }),
          el("span", {
            className: "telemetry-value text-text-secondary",
            text: bestScore.toLocaleString(),
          }),
        ),
      );
    }

    telemetryLeft.appendChild(
      el(
        "div",
        { className: "telemetry-item" },
        el("span", { className: "telemetry-label", text: "Streak" }),
        el("span", {
          className: "telemetry-value",
          text: String(activeSession.streak),
        }),
      ),
    );

    const telemetryRight = el("div", { className: "flex items-center gap-2.5" });

    timerValueNode = null;
    if (activeSession.mode === "timed") {
      const tVal = el("span", {
        className: [
          "telemetry-value text-base",
          activeSession.remainingMs <= 5_000
            ? "text-status-err"
            : activeSession.remainingMs <= 15_000
              ? "text-accent-amber"
              : "text-text-primary",
        ].join(" "),
        text: formatTimer(activeSession.remainingMs),
      });
      timerValueNode = tVal;
      telemetryRight.appendChild(
        el(
          "div",
          { className: "telemetry-item items-end" },
          el("span", { className: "telemetry-label", text: "Timer" }),
          tVal,
        ),
      );
    }

    const telemetryBar = el(
      "div",
      { className: "telemetry-bar" },
      telemetryLeft,
      telemetryRight,
    );

    // Flat Progress Bar
    timerProgressNode = null;
    let progressTrack: HTMLElement | null = null;
    if (activeSession.mode === "daily") {
      const donePct =
        activeSession.deck.length > 0
          ? (activeSession.answers.length / activeSession.deck.length) * 100
          : 0;
      const fill = el("div", { className: "progress-fill is-amber" });
      fill.style.width = `${Math.max(0, Math.min(100, donePct))}%`;
      progressTrack = el("div", { className: "progress-track mt-2" }, fill);
    } else if (activeSession.mode === "timed") {
      const totalMs = activeSession.timedDurationSec * 1000;
      const pct = totalMs > 0 ? (activeSession.remainingMs / totalMs) * 100 : 0;
      const fill = el("div", {
        className: [
          "progress-fill",
          pct <= 15 ? "is-danger" : pct <= 35 ? "is-amber" : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
      fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      timerProgressNode = fill;
      progressTrack = el("div", { className: "progress-track mt-2" }, fill);
    }

    // Aircraft Viewport
    const isIllustration = current.media.kind === "illustration";
    const loadingBadge = el("div", {
      className:
        "absolute inset-0 flex items-center justify-center pointer-events-none",
      attrs: { hidden: true },
    });
    loadingBadge.appendChild(
      el("span", {
        className: "badge bg-panel/95 text-text-secondary",
        text: "LOADING AIRCRAFT...",
      }),
    );

    const imgEl = el("img", {
      className: activeSession.answered ? "media-img is-loaded" : "media-img",
      attrs: {
        src: current.media.src,
        alt: "Aircraft to identify",
        decoding: "async",
      },
    });

    const markLoaded = (): void => {
      if (myRoundToken !== roundToken) return;
      if (slowLoadTimeoutId !== null) {
        window.clearTimeout(slowLoadTimeoutId);
        slowLoadTimeoutId = null;
      }
      loadingBadge.hidden = true;
      imgEl.classList.add("is-loaded");
    };

    if (activeSession.answered || (imgEl.complete && imgEl.naturalWidth > 0)) {
      imgEl.classList.add("is-loaded");
    } else {
      slowLoadTimeoutId = window.setTimeout(() => {
        if (myRoundToken === roundToken && !imgEl.classList.contains("is-loaded")) {
          loadingBadge.hidden = false;
        }
      }, 1200);
      imgEl.addEventListener("load", markLoaded, { once: true });
      imgEl.addEventListener("error", markLoaded, { once: true });
    }

    const mediaFrame = el(
      "div",
      {
        className: isIllustration
          ? "media-frame media-frame--illustration mt-3"
          : "media-frame media-frame--photo mt-3",
      },
      el("span", {
        className: "media-badge",
        text: isIllustration ? "ILLUSTRATION" : "PHOTO",
      }),
      imgEl,
      loadingBadge,
    );

    // 2x2 Choice Grid
    clearHoverUnlockListener();
    const shouldLockHover = hoverLocked && !activeSession.answered;
    const choiceGrid = el(
      "div",
      {
        id: "choices",
        className: shouldLockHover
          ? "choice-grid mt-3.5 is-hover-locked"
          : "choice-grid mt-3.5",
        attrs: { role: "group", "aria-label": "Aircraft answer choices" },
      },
      ...activeSession.currentChoices.map((choiceText, idx) => {
        const classes = ["choice-card"];
        if (activeSession.answered) {
          if (choiceText === correctAnswer) {
            classes.push("is-correct");
          } else if (choiceText === activeSession.selectedAnswer) {
            classes.push("is-wrong");
          } else {
            classes.push("is-dimmed");
          }
        }

        return el(
          "button",
          {
            className: classes.join(" "),
            attrs: {
              type: "button",
              disabled: activeSession.answered,
            },
            on: {
              click: (ev) => {
                // Mouse/touch clicks have detail > 0; keyboard-triggered clicks have detail === 0
                submitAnswer(choiceText, ev.detail > 0);
              },
            },
          },
          el("span", {
            className: "choice-key",
            text: String(idx + 1),
            attrs: { "aria-hidden": "true" },
          }),
          el("span", { className: "flex-1 min-w-0", text: choiceText }),
        );
      }),
    );

    if (shouldLockHover) {
      const unlockHover = (): void => {
        hoverLocked = false;
        choiceGrid.classList.remove("is-hover-locked");
        removeHoverUnlockListener = null;
      };
      window.addEventListener("pointermove", unlockHover, {
        once: true,
        passive: true,
      });
      removeHoverUnlockListener = () => {
        window.removeEventListener("pointermove", unlockHover);
      };
    }

    // Post-Answer Mini-Card + Next Button
    liveCommunityHost = null;
    liveCommunityMediaId = null;
    let postAnswerSection: HTMLElement | null = null;
    if (activeSession.answered) {
      const wasCorrect = activeSession.selectedAnswer === correctAnswer;
      const ac = current.aircraft;
      const isLastDaily =
        activeSession.mode === "daily" &&
        activeSession.deckIndex + 1 >= activeSession.deck.length;

      const statusPill = wasCorrect
        ? el(
            "span",
            { className: "badge badge-ok" },
            svgIcon("check", 12),
            "CORRECT",
          )
        : el(
            "span",
            { className: "badge badge-err" },
            svgIcon("x", 12),
            "MISSED",
          );

      const nextBtn = el(
        "button",
        {
          className: "btn btn-primary shrink-0",
          attrs: { type: "button" },
          on: { click: () => advanceToNextRound() },
        },
        isLastDaily ? "View Results" : "Next",
        svgIcon("arrowRight", 15),
      );

      const mediaPrefix = isIllustration ? "Illustration" : "Photo";
      const attribLink = externalLink(
        current.media.sourceUrl,
        `${mediaPrefix}: ${current.media.author} · ${current.media.license}`,
        "text-[11px] font-mono text-text-muted hover:text-accent-blue hover:underline truncate",
      );

      const communityHost = el("div");
      liveCommunityHost = communityHost;
      liveCommunityMediaId = current.media.id;
      renderLiveCommunityHost();

      postAnswerSection = el(
        "section",
        {
          className: "efb-panel p-4 mt-3.5 space-y-3",
          attrs: { "aria-live": "polite" },
        },
        el(
          "div",
          {
            className:
              "flex flex-col sm:flex-row sm:items-center justify-between gap-3",
          },
          el(
            "div",
            { className: "min-w-0" },
            el(
              "div",
              { className: "flex flex-wrap items-center gap-2" },
              statusPill,
              el("span", {
                className: "text-base font-bold text-text-primary",
                text: ac.model,
              }),
              el("span", {
                className: "badge badge-amber",
                text: ac.icao,
                title: "ICAO Type Designator",
              }),
            ),
            el("div", {
              className:
                "font-mono text-xs text-text-secondary mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1",
              text: `${ac.facts.role} · First flight ${ac.facts.firstFlight} · Wingspan ${ac.facts.wingspanM} m`,
            }),
          ),
          nextBtn,
        ),
        el("p", {
          className:
            "text-xs sm:text-sm text-text-secondary leading-relaxed border-t border-border-subtle pt-2.5",
          text: ac.facts.clue,
        }),
        communityHost,
        el(
          "div",
          {
            className:
              "flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]",
          },
          attribLink,
          el("span", {
            className: "font-mono text-[10px] text-text-muted hidden sm:inline",
            text: "Keys: 1–4 Answer · Enter/Space Next",
          }),
        ),
      );
    }

    const wrapper = el("div", undefined, topMeta, telemetryBar);
    if (progressTrack) wrapper.appendChild(progressTrack);
    wrapper.appendChild(mediaFrame);
    wrapper.appendChild(choiceGrid);
    if (postAnswerSection) wrapper.appendChild(postAnswerSection);

    return wrapper;
  }

  // =========================================================================
  // RECAP SCREEN
  // =========================================================================

  function renderRecapScreen(): HTMLElement {
    if (!session) return renderStartScreen();
    const s = session;

    const total = s.totalAnswered;
    const accuracy = total > 0 ? Math.round((s.correctCount / total) * 100) : 0;

    const titleText =
      s.mode === "daily"
        ? `Daily Challenge #${s.dailyNumber} Complete`
        : s.mode === "timed"
          ? `${s.timedDurationSec}s Timed Run Complete`
          : "Endless Session Summary";

    const subtitleText =
      s.mode === "daily"
        ? getDailyQuip(s.correctCount, s.deck.length || DAILY_ROUND_COUNT)
        : `${mediaFilterLabel(s.mediaFilter)} · ${difficultyLabel(s.difficulty)}`;

    const heroBadges = el("div", { className: "flex flex-wrap items-center gap-2 mb-2" });
    heroBadges.appendChild(
      el("span", {
        className: "badge badge-blue",
        text: s.mode === "daily" ? `${s.dailyDate} UTC` : s.mode.toUpperCase(),
      }),
    );
    if (s.isNewRecord) {
      heroBadges.appendChild(
        el("span", {
          className: "badge badge-amber",
          text: "NEW PERSONAL BEST",
        }),
      );
    }

    // Stat tiles row
    const recapStats = el(
      "div",
      { className: "grid grid-cols-2 sm:grid-cols-3 gap-3 mt-5" },
      el(
        "div",
        { className: "stat-tile bg-canvas" },
        el("span", {
          className: "telemetry-label",
          text: "Score",
        }),
        el("span", {
          className: "font-mono text-2xl font-bold text-accent-amber",
          text: `${s.correctCount}/${total}`,
        }),
      ),
      el(
        "div",
        { className: "stat-tile bg-canvas" },
        el("span", { className: "telemetry-label", text: "Accuracy" }),
        el("span", {
          className: "font-mono text-2xl font-bold text-text-primary",
          text: `${accuracy}%`,
        }),
      ),
      el(
        "div",
        { className: "stat-tile bg-canvas col-span-2 sm:col-span-1" },
        el("span", {
          className: "telemetry-label",
          text: s.mode === "daily" ? "Daily Streak" : "Best Streak",
        }),
        el("span", {
          className: "font-mono text-2xl font-bold text-text-primary",
          text:
            s.mode === "daily"
              ? `${getActiveDailyStreakCount()}d`
              : String(s.bestSessionStreak),
        }),
      ),
    );

    // Daily Share & Countdown panel
    let dailyShareBlock: HTMLElement | null = null;
    if (s.mode === "daily") {
      const shareText = formatDailyShareText(
        s.dailyNumber,
        s.answers,
        s.correctCount,
      );

      const tileRow = el(
        "div",
        {
          className: "flex flex-wrap items-center gap-1.5 my-3",
          attrs: { "aria-label": "Round-by-round results" },
        },
        ...s.answers.map((ok, idx) =>
          el("span", {
            className: [
              "w-7 h-7 rounded border font-mono text-xs font-bold inline-flex items-center justify-center",
              ok
                ? "bg-status-ok-bg border-status-ok text-status-ok"
                : "bg-status-err-bg border-status-err text-status-err",
            ].join(" "),
            text: String(idx + 1),
            title: `Round ${idx + 1}: ${ok ? "Correct" : "Missed"}`,
          }),
        ),
      );

      const copyFeedback = el("span", {
        className: "font-mono text-xs text-status-ok",
        attrs: { hidden: true, "aria-live": "polite" },
        text: "Copied to clipboard",
      });

      const fallbackBox = el("div", {
        className: "mt-3 space-y-1.5",
        attrs: { hidden: true },
      });
      const fallbackTextarea = el("textarea", {
        className:
          "efb-input font-mono text-xs min-h-[76px] resize-none select-all",
        attrs: {
          readonly: true,
          rows: 3,
          "aria-label": "Shareable Daily Challenge result text",
        },
      });
      fallbackTextarea.value = shareText;
      fallbackBox.appendChild(
        el("div", {
          className: "font-mono text-[11px] text-text-secondary",
          text: "Clipboard access was blocked — copy your result below:",
        }),
      );
      fallbackBox.appendChild(fallbackTextarea);

      const copyBtn = el(
        "button",
        {
          className: "btn btn-primary",
          attrs: { type: "button" },
          on: {
            click: async () => {
              try {
                if (
                  navigator.clipboard &&
                  typeof navigator.clipboard.writeText === "function"
                ) {
                  await navigator.clipboard.writeText(shareText);
                  copyFeedback.hidden = false;
                  fallbackBox.hidden = true;
                  return;
                }
              } catch {
                // Fall through to safe inline textarea fallback (no window.prompt)
              }
              fallbackBox.hidden = false;
              copyFeedback.hidden = true;
              fallbackTextarea.focus();
              fallbackTextarea.select();
            },
          },
        },
        svgIcon("copy", 15),
        "Copy Result",
      );

      const countdownEl = el("span", {
        className: "font-mono text-xs text-text-secondary",
        text: `Next Daily in ${formatUtcCountdown()}`,
      });

      clearCountdownTimer();
      countdownIntervalId = window.setInterval(() => {
        if (currentScreen !== "recap") {
          clearCountdownTimer();
          return;
        }
        countdownEl.textContent = `Next Daily in ${formatUtcCountdown()}`;
      }, 1000);

      dailyShareBlock = el(
        "div",
        { className: "mt-5 pt-5 border-t border-border-subtle" },
        el(
          "div",
          { className: "flex flex-wrap items-center justify-between gap-2" },
          el("span", { className: "efb-label", text: "Flight Log" }),
          countdownEl,
        ),
        tileRow,
        el(
          "div",
          { className: "flex flex-wrap items-center gap-3 mt-3" },
          copyBtn,
          copyFeedback,
        ),
        fallbackBox,
      );
    }

    // Action Buttons
    const actionsRow = el(
      "div",
      { className: "flex flex-wrap items-center gap-2.5 mt-6 pt-5 border-t border-border-subtle" },
      s.mode === "daily"
        ? el(
            "button",
            {
              className: "btn btn-secondary",
              attrs: { type: "button" },
              on: {
                click: () => {
                  clearAllTimers();
                  session = null;
                  startTab = "freeplay";
                  currentScreen = "start";
                  renderScreen();
                },
              },
            },
            "Play Free Play",
            svgIcon("arrowRight", 15),
          )
        : el(
            "button",
            {
              className: "btn btn-primary",
              attrs: { type: "button" },
              on: { click: () => startFreePlay() },
            },
            "Play Again",
            svgIcon("arrowRight", 15),
          ),
      el("button", {
        className: "btn btn-secondary",
        text: "Back to Menu",
        attrs: { type: "button" },
        on: {
          click: () => {
            clearAllTimers();
            session = null;
            currentScreen = "start";
            renderScreen();
          },
        },
      }),
      el("a", {
        className: "btn btn-ghost",
        text: "Browse Hangar",
        attrs: { href: "/hangar/" },
      }),
    );

    // Daily Community Comparison container (populates live when /api/stats is active)
    liveDailyCommunityHost = null;
    liveDailyCommunityDate = null;
    let dailyCommunityHost: HTMLElement | null = null;
    if (s.mode === "daily") {
      dailyCommunityHost = el("div");
      liveDailyCommunityHost = dailyCommunityHost;
      liveDailyCommunityDate = s.dailyDate;
      liveDailyCommunityScore = s.correctCount;
      renderLiveDailyCommunityHost();
    }

    const summaryCard = el(
      "section",
      { className: "efb-panel p-5 sm:p-6" },
      heroBadges,
      el("h1", {
        className: "text-xl sm:text-2xl font-bold text-text-primary tracking-tight",
        text: titleText,
      }),
      el("p", {
        className: "text-sm text-text-secondary mt-1",
        text: subtitleText,
      }),
      recapStats,
      dailyCommunityHost,
      dailyShareBlock,
      actionsRow,
    );

    // Missed Aircraft Review List
    const missedPanel = el("section", { className: "efb-panel p-5 sm:p-6" });
    missedPanel.appendChild(
      el(
        "div",
        { className: "flex items-center justify-between gap-2 mb-4" },
        el("h2", {
          className: "text-base font-bold text-text-primary",
          text:
            s.missed.length > 0
              ? `Missed Aircraft (${s.missed.length})`
              : "Missed Aircraft",
        }),
        el("span", {
          className: "efb-label",
          text: "DEBRIEF",
        }),
      ),
    );

    if (s.missed.length === 0) {
      missedPanel.appendChild(
        el(
          "div",
          {
            className:
              "p-4 rounded border border-status-ok/40 bg-status-ok-bg flex items-center gap-2.5 text-sm text-text-primary",
          },
          svgIcon("check", 18, "text-status-ok shrink-0"),
          el("span", {
            text:
              total > 0
                ? "Zero missed aircraft — spotless recognition check."
                : "No missed aircraft recorded in this session.",
          }),
        ),
      );
    } else {
      const list = el("div", { className: "space-y-3" });
      for (const item of s.missed) {
        const isIllus = item.mediaKind === "illustration";
        const thumb = el(
          "div",
          {
            className: [
              "w-24 sm:w-28 aspect-[16/10] rounded border border-border-subtle overflow-hidden shrink-0 flex items-center justify-center",
              isIllus ? "bg-paper-illustration" : "bg-[#0A0E12]",
            ].join(" "),
          },
          el("img", {
            className: isIllus
              ? "w-full h-full object-contain p-1"
              : "w-full h-full object-cover",
            attrs: {
              src: item.mediaSrc,
              alt: item.model,
              loading: "lazy",
              decoding: "async",
            },
          }),
        );

        const row = el(
          "div",
          {
            className:
              "p-3 rounded border border-border-subtle bg-canvas flex flex-col sm:flex-row sm:items-center justify-between gap-3",
          },
          el(
            "div",
            { className: "flex items-center gap-3 min-w-0" },
            thumb,
            el(
              "div",
              { className: "min-w-0" },
              el("div", {
                className: "text-sm font-semibold text-text-primary truncate",
                text: item.model,
              }),
              el(
                "div",
                { className: "font-mono text-xs mt-1 space-y-0.5" },
                el("div", {
                  className: "text-status-ok",
                  text: `Correct: ${item.correctAnswer}`,
                }),
                el("div", {
                  className: "text-status-err",
                  text: `Your guess: ${item.userAnswer}`,
                }),
              ),
            ),
          ),
          el("a", {
            className: "btn btn-secondary btn-sm shrink-0 self-start sm:self-center",
            text: "Hangar Info →",
            attrs: { href: `/hangar/#${encodeURIComponent(item.aircraftId)}` },
          }),
        );
        list.appendChild(row);
      }
      missedPanel.appendChild(list);
    }

    return el("div", { className: "space-y-5" }, summaryCard, missedPanel);
  }

  // =========================================================================
  // RENDER DISPATCHER & KEYBOARD CONTROLS
  // =========================================================================

  function renderScreen(): void {
    clearEl(mainCol);
    if (currentScreen === "start") {
      clearAllTimers();
      liveCommunityHost = null;
      liveCommunityMediaId = null;
      liveDailyCommunityHost = null;
      liveDailyCommunityDate = null;
      mainCol.appendChild(renderStartScreen());
    } else if (currentScreen === "game") {
      clearCountdownTimer();
      liveDailyCommunityHost = null;
      liveDailyCommunityDate = null;
      mainCol.appendChild(renderGameScreen());
    } else {
      clearGameTimers();
      liveCommunityHost = null;
      liveCommunityMediaId = null;
      mainCol.appendChild(renderRecapScreen());
    }
  }

  window.addEventListener("keydown", (ev) => {
    // Handle Escape for quit modal
    if (ev.key === "Escape" && quitModalOpen) {
      ev.preventDefault();
      closeQuitModal();
      return;
    }

    if (quitModalOpen || currentScreen !== "game" || !session) return;

    // Ignore shortcuts when typing in an input or with modifier keys
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (!session.answered) {
      if (ev.key >= "1" && ev.key <= "4") {
        const idx = Number(ev.key) - 1;
        const choice = session.currentChoices[idx];
        if (choice !== undefined) {
          ev.preventDefault();
          submitAnswer(choice, false);
        }
      }
    } else if (ev.key === "Enter" || ev.key === " ") {
      const targetEl = ev.target as HTMLElement | null;
      // Do not hijack Enter/Space when user focused a link or another control (e.g. header nav, sound, quit)
      if (
        targetEl &&
        (targetEl.tagName === "A" ||
          (targetEl.tagName === "BUTTON" &&
            !targetEl.classList.contains("choice-card")))
      ) {
        return;
      }
      ev.preventDefault();
      advanceToNextRound();
    }
  });

  renderScreen();
}

initGameApp();
