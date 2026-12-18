import type { Aircraft, AircraftDataset, DeckItem, MediaAsset } from "../types/game";

const FNV_OFFSET_BASIS_32 = 0x811c9dc5;
const FNV_PRIME_32 = 0x01000193;
const DAILY_EPOCH_UTC_MS = Date.UTC(2026, 0, 1);
const MS_PER_DAY = 86_400_000;

/**
 * FNV-1a 32-bit unsigned hash for deterministic string seeding.
 */
export function hashString(str: string): number {
  let hash = FNV_OFFSET_BASIS_32;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME_32);
  }
  return hash >>> 0;
}

/**
 * Mulberry32 deterministic PRNG yielding floats in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Current UTC date formatted as YYYY-MM-DD so Daily Challenges are globally synchronized.
 */
export function getTodayUtcString(now: Date = new Date()): string {
  return formatUtcDate(now);
}

/**
 * Previous UTC calendar date formatted as YYYY-MM-DD.
 */
export function getYesterdayUtcString(now: Date = new Date()): string {
  const yesterday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)
  );
  return formatUtcDate(yesterday);
}

/**
 * Daily Challenge edition number: days since 2026-01-01 UTC (1-indexed, always >= 1).
 */
export function getDailyNumber(now: Date = new Date()): number {
  const todayUtcMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  );
  const diffDays = Math.floor((todayUtcMs - DAILY_EPOCH_UTC_MS) / MS_PER_DAY) + 1;
  return Math.max(1, diffDays);
}

function seededShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const current = copy[i];
    const swap = copy[j];
    if (current !== undefined && swap !== undefined) {
      copy[i] = swap;
      copy[j] = current;
    }
  }
  return copy;
}

function pickSeeded<T>(items: readonly T[], rng: () => number): T | undefined {
  if (items.length === 0) return undefined;
  const index = Math.floor(rng() * items.length);
  return items[index];
}

/**
 * Deterministic Daily Challenge deck builder.
 * Selects up to `count` (default 10) distinct aircraft models for `dateStr`,
 * mixing photos and illustrations when both are available.
 */
export function getDailyDeck(
  dataset: AircraftDataset,
  dateStr: string = getTodayUtcString(),
  count = 10
): DeckItem[] {
  const targetCount = Math.max(0, Math.floor(count));
  if (targetCount === 0 || dataset.aircraft.length === 0 || dataset.media.length === 0) {
    return [];
  }

  const aircraftById = new Map<string, Aircraft>();
  for (const aircraft of dataset.aircraft) {
    aircraftById.set(aircraft.id, aircraft);
  }

  const photosByAircraft = new Map<string, MediaAsset[]>();
  const illustrationsByAircraft = new Map<string, MediaAsset[]>();

  // Sort media deterministically by id before grouping so JSON ordering never alters output.
  const sortedMedia = dataset.media.slice().sort((a, b) => a.id.localeCompare(b.id));
  for (const media of sortedMedia) {
    if (!aircraftById.has(media.aircraftId)) continue;
    const bucketMap = media.kind === "illustration" ? illustrationsByAircraft : photosByAircraft;
    const bucket = bucketMap.get(media.aircraftId);
    if (bucket) {
      bucket.push(media);
    } else {
      bucketMap.set(media.aircraftId, [media]);
    }
  }

  const allValidIds = Array.from(
    new Set([...photosByAircraft.keys(), ...illustrationsByAircraft.keys()])
  ).sort((a, b) => a.localeCompare(b));

  if (allValidIds.length === 0) {
    return [];
  }

  const effectiveCount = Math.min(targetCount, allValidIds.length);
  const rng = mulberry32(hashString(`planeguesser-daily:${dateStr}`));

  const illustrationCapableIds = Array.from(illustrationsByAircraft.keys()).sort((a, b) =>
    a.localeCompare(b)
  );
  const photoCapableIds = Array.from(photosByAircraft.keys()).sort((a, b) =>
    a.localeCompare(b)
  );

  // Aim for ~30% illustrations when both kinds exist so Daily feels rich and varied.
  let desiredIllustrations = 0;
  if (illustrationCapableIds.length > 0 && photoCapableIds.length > 0) {
    const rawTarget = effectiveCount >= 3 ? Math.round(effectiveCount * 0.3) : 1;
    desiredIllustrations = Math.min(
      illustrationCapableIds.length,
      Math.max(1, rawTarget),
      effectiveCount
    );
    // Ensure we leave room for photos when photos are available and effectiveCount >= 2.
    if (effectiveCount >= 2 && desiredIllustrations >= effectiveCount) {
      desiredIllustrations = effectiveCount - 1;
    }
  } else if (illustrationCapableIds.length > 0) {
    desiredIllustrations = Math.min(illustrationCapableIds.length, effectiveCount);
  }

  const usedAircraftIds = new Set<string>();
  const selected: DeckItem[] = [];

  // 1. Pick illustration items first (ensuring distinct aircraft).
  const shuffledIllustrationIds = seededShuffle(illustrationCapableIds, rng);
  for (const aircraftId of shuffledIllustrationIds) {
    if (selected.length >= desiredIllustrations) break;
    const aircraft = aircraftById.get(aircraftId);
    const mediaPool = illustrationsByAircraft.get(aircraftId);
    if (!aircraft || !mediaPool || mediaPool.length === 0) continue;
    const chosenMedia = pickSeeded(mediaPool, rng);
    if (!chosenMedia) continue;
    usedAircraftIds.add(aircraftId);
    selected.push({ aircraft, media: chosenMedia });
  }

  // 2. Fill remaining slots with photo items from unused aircraft.
  const shuffledPhotoIds = seededShuffle(photoCapableIds, rng);
  for (const aircraftId of shuffledPhotoIds) {
    if (selected.length >= effectiveCount) break;
    if (usedAircraftIds.has(aircraftId)) continue;
    const aircraft = aircraftById.get(aircraftId);
    const mediaPool = photosByAircraft.get(aircraftId);
    if (!aircraft || !mediaPool || mediaPool.length === 0) continue;
    const chosenMedia = pickSeeded(mediaPool, rng);
    if (!chosenMedia) continue;
    usedAircraftIds.add(aircraftId);
    selected.push({ aircraft, media: chosenMedia });
  }

  // 3. Fallback: if photo-capable unused aircraft ran short, fill with remaining illustration-capable aircraft.
  if (selected.length < effectiveCount) {
    for (const aircraftId of shuffledIllustrationIds) {
      if (selected.length >= effectiveCount) break;
      if (usedAircraftIds.has(aircraftId)) continue;
      const aircraft = aircraftById.get(aircraftId);
      const mediaPool = illustrationsByAircraft.get(aircraftId);
      if (!aircraft || !mediaPool || mediaPool.length === 0) continue;
      const chosenMedia = pickSeeded(mediaPool, rng);
      if (!chosenMedia) continue;
      usedAircraftIds.add(aircraftId);
      selected.push({ aircraft, media: chosenMedia });
    }
  }

  // Interleave photos and illustrations deterministically while avoiding back-to-back manufacturers when possible.
  const shuffledSelection = seededShuffle(selected, rng);
  const ordered: DeckItem[] = [];
  const remaining = shuffledSelection.slice();

  while (remaining.length > 0) {
    const prev = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i];
      if (!candidate) continue;
      let score = 0;
      if (prev) {
        if (candidate.aircraft.manufacturer === prev.aircraft.manufacturer) {
          score += 10;
        }
        if (candidate.media.kind === prev.media.kind) {
          score += 2;
        }
      }
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
        if (score === 0) break;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    if (picked) {
      ordered.push(picked);
    }
  }

  return ordered;
}
