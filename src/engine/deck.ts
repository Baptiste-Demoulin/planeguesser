import type {
  Aircraft,
  AircraftCategory,
  AircraftDataset,
  AircraftSize,
  DeckItem,
  Difficulty,
  FleetFilter,
  MediaFilter,
} from "../types/game";

const CATEGORY_FILTERS: ReadonlySet<string> = new Set<AircraftCategory>([
  "commercial",
  "cargo",
  "military",
  "business",
  "historic",
]);

const SIZE_FILTERS: ReadonlySet<string> = new Set<AircraftSize>([
  "widebody",
  "narrowbody",
  "regional",
  "tactical",
  "light",
]);

function matchesFleetFilter(aircraft: Aircraft, fleetFilter: FleetFilter): boolean {
  if (fleetFilter === "all") return true;
  if (CATEGORY_FILTERS.has(fleetFilter)) {
    return aircraft.category === fleetFilter;
  }
  if (SIZE_FILTERS.has(fleetFilter)) {
    return aircraft.size === fleetFilter;
  }
  return aircraft.manufacturer === fleetFilter;
}

/**
 * Filter the dataset into playable DeckItems matching the chosen media and fleet filters.
 */
export function filterPool(
  dataset: AircraftDataset,
  mediaFilter: MediaFilter,
  fleetFilter: FleetFilter
): DeckItem[] {
  const aircraftById = new Map<string, Aircraft>();
  for (const aircraft of dataset.aircraft) {
    aircraftById.set(aircraft.id, aircraft);
  }

  const pool: DeckItem[] = [];
  for (const media of dataset.media) {
    if (mediaFilter !== "all" && media.kind !== mediaFilter) {
      continue;
    }
    const aircraft = aircraftById.get(media.aircraftId);
    if (!aircraft) {
      continue;
    }
    if (!matchesFleetFilter(aircraft, fleetFilter)) {
      continue;
    }
    pool.push({ aircraft, media });
  }

  return pool;
}

/**
 * Returns the canonical answer string for an aircraft at the requested difficulty.
 */
export function getCorrectAnswer(aircraft: Aircraft, difficulty: Difficulty): string {
  switch (difficulty) {
    case "manufacturer":
      return aircraft.manufacturer;
    case "family":
      return aircraft.family;
    case "model":
      return aircraft.model;
  }
}

/**
 * Counts how many unique answer labels exist in a pool for a given difficulty.
 */
export function countDistinctAnswers(pool: readonly DeckItem[], difficulty: Difficulty): number {
  const distinct = new Set<string>();
  for (const item of pool) {
    distinct.add(getCorrectAnswer(item.aircraft, difficulty));
  }
  return distinct.size;
}

function shuffleArray<T>(items: readonly T[], rng: () => number): T[] {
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

/**
 * Smart shuffle that includes every DeckItem once while:
 * 1. Avoiding back-to-back identical manufacturers whenever possible.
 * 2. Spacing out multiple media assets belonging to the same aircraft.id.
 * 3. Cycling evenly through distinct aircraft before repeating models.
 */
export function buildShuffledDeck(
  pool: readonly DeckItem[],
  rng: () => number = Math.random
): DeckItem[] {
  if (pool.length <= 1) {
    return pool.slice();
  }

  const remaining = shuffleArray(pool, rng);
  const distinctAircraftCount = new Set(pool.map((item) => item.aircraft.id)).size;
  const aircraftCooldown = Math.min(6, Math.max(1, distinctAircraftCount - 1));

  const result: DeckItem[] = [];
  const lastSeenAt = new Map<string, number>();
  const usageCount = new Map<string, number>();

  while (remaining.length > 0) {
    const currentPos = result.length;
    const prevItem = result[currentPos - 1];

    let bestIndex = 0;
    let bestPenalty = Number.POSITIVE_INFINITY;

    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i];
      if (!candidate) continue;

      let penalty = 0;
      const aircraftId = candidate.aircraft.id;
      const used = usageCount.get(aircraftId) ?? 0;
      const prevSeen = lastSeenAt.get(aircraftId);

      if (prevItem) {
        if (aircraftId === prevItem.aircraft.id) {
          penalty += 10_000;
        }
        if (candidate.aircraft.manufacturer === prevItem.aircraft.manufacturer) {
          penalty += 200;
        }
      }

      if (prevSeen !== undefined) {
        const distance = currentPos - prevSeen;
        if (distance <= aircraftCooldown) {
          penalty += (aircraftCooldown - distance + 1) * 500;
        }
      }

      penalty += used * 50;

      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestIndex = i;
        if (penalty === 0) break;
      }
    }

    const picked = remaining.splice(bestIndex, 1)[0];
    if (picked) {
      const id = picked.aircraft.id;
      lastSeenAt.set(id, currentPos);
      usageCount.set(id, (usageCount.get(id) ?? 0) + 1);
      result.push(picked);
    }
  }

  return result;
}

/**
 * Generates up to 4 unique answer choices including the correct answer.
 * In "model" difficulty, prefers plausible distractors sharing category and/or size,
 * then falls back cleanly to the rest of the pool without duplicates or infinite loops.
 */
export function generateChoices(
  current: Aircraft,
  pool: readonly DeckItem[],
  difficulty: Difficulty,
  rng: () => number = Math.random
): string[] {
  const correctAnswer = getCorrectAnswer(current, difficulty);
  const maxChoices = 4;

  // Map each distinct distractor label to its best plausibility tier (lower is more plausible).
  const distractorTiers = new Map<string, number>();

  for (const item of pool) {
    const candidate = item.aircraft;
    const label = getCorrectAnswer(candidate, difficulty);
    if (label === correctAnswer) continue;

    let tier = 3;
    if (difficulty === "model") {
      if (candidate.category === current.category && candidate.size === current.size) {
        tier = 1;
      } else if (
        candidate.category === current.category ||
        candidate.size === current.size ||
        candidate.manufacturer === current.manufacturer
      ) {
        tier = 2;
      }
    } else if (difficulty === "family") {
      if (candidate.category === current.category && candidate.size === current.size) {
        tier = 1;
      } else if (candidate.category === current.category) {
        tier = 2;
      }
    } else {
      // manufacturer
      if (candidate.category === current.category) {
        tier = 1;
      } else if (candidate.size === current.size) {
        tier = 2;
      }
    }

    const existingTier = distractorTiers.get(label);
    if (existingTier === undefined || tier < existingTier) {
      distractorTiers.set(label, tier);
    }
  }

  const tier1: string[] = [];
  const tier2: string[] = [];
  const tier3: string[] = [];

  for (const [label, tier] of distractorTiers.entries()) {
    if (tier === 1) {
      tier1.push(label);
    } else if (tier === 2) {
      tier2.push(label);
    } else {
      tier3.push(label);
    }
  }

  const distractors: string[] = [];
  const tiers = [
    shuffleArray(tier1, rng),
    shuffleArray(tier2, rng),
    shuffleArray(tier3, rng),
  ];

  for (const bucket of tiers) {
    for (const label of bucket) {
      if (distractors.length >= maxChoices - 1) break;
      distractors.push(label);
    }
    if (distractors.length >= maxChoices - 1) break;
  }

  return shuffleArray([correctAnswer, ...distractors], rng);
}
