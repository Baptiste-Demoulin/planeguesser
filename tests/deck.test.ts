import { describe, expect, it } from "vitest";
import {
  buildShuffledDeck,
  countDistinctAnswers,
  filterPool,
  generateChoices,
  getCorrectAnswer,
} from "../src/engine/deck";
import { mulberry32 } from "../src/engine/prng";
import type { Aircraft, AircraftDataset, DeckItem, MediaAsset } from "../src/types/game";

function buildDataset(): AircraftDataset {
  const aircraft: Aircraft[] = [
    {
      id: "a350-900",
      icao: "A359",
      manufacturer: "Airbus",
      family: "Airbus A350",
      model: "Airbus A350-900",
      category: "commercial",
      size: "widebody",
      facts: { firstFlight: 2013, role: "Long-range widebody", wingspanM: 64.75, clue: "Curved blended winglets and cockpit mask" },
    },
    {
      id: "a330-300",
      icao: "A333",
      manufacturer: "Airbus",
      family: "Airbus A330",
      model: "Airbus A330-300",
      category: "commercial",
      size: "widebody",
      facts: { firstFlight: 1992, role: "Medium/long-range widebody", wingspanM: 60.3, clue: "Twin-engine widebody with tilted main gear" },
    },
    {
      id: "a320",
      icao: "A320",
      manufacturer: "Airbus",
      family: "Airbus A320",
      model: "Airbus A320",
      category: "commercial",
      size: "narrowbody",
      facts: { firstFlight: 1987, role: "Short/medium-range narrowbody", wingspanM: 35.8, clue: "Rounded nose and wingtip fences or sharklets" },
    },
    {
      id: "b787-9",
      icao: "B789",
      manufacturer: "Boeing",
      family: "Boeing 787",
      model: "Boeing 787-9",
      category: "commercial",
      size: "widebody",
      facts: { firstFlight: 2013, role: "Long-range widebody", wingspanM: 60.12, clue: "Serrated engine nacelles and raked wingtips" },
    },
    {
      id: "b777-300er",
      icao: "B77W",
      manufacturer: "Boeing",
      family: "Boeing 777",
      model: "Boeing 777-300ER",
      category: "commercial",
      size: "widebody",
      facts: { firstFlight: 2003, role: "Long-range widebody", wingspanM: 64.8, clue: "Blade-shaped APU exhaust and 6-wheel main bogies" },
    },
    {
      id: "b737-800",
      icao: "B738",
      manufacturer: "Boeing",
      family: "Boeing 737",
      model: "Boeing 737-800",
      category: "commercial",
      size: "narrowbody",
      facts: { firstFlight: 1997, role: "Short/medium-range narrowbody", wingspanM: 35.79, clue: "Flattened engine nacelles and low stance" },
    },
    {
      id: "e190",
      icao: "E190",
      manufacturer: "Embraer",
      family: "Embraer E-Jet",
      model: "Embraer E190",
      category: "commercial",
      size: "regional",
      facts: { firstFlight: 2004, role: "Regional airliner", wingspanM: 28.72, clue: "Double-bubble fuselage and pointed nose" },
    },
    {
      id: "crj900",
      icao: "CRJ9",
      manufacturer: "Bombardier",
      family: "Bombardier CRJ",
      model: "Bombardier CRJ-900",
      category: "commercial",
      size: "regional",
      facts: { firstFlight: 2001, role: "Regional jet", wingspanM: 24.85, clue: "T-tail with rear-mounted engines" },
    },
    {
      id: "f16",
      icao: "F16",
      manufacturer: "General Dynamics",
      family: "F-16 Fighting Falcon",
      model: "F-16 Fighting Falcon",
      category: "military",
      size: "tactical",
      facts: { firstFlight: 1974, role: "Multirole fighter", wingspanM: 9.96, clue: "Bubble canopy and single ventral air intake" },
    },
    {
      id: "g650",
      icao: "GLF6",
      manufacturer: "Gulfstream",
      family: "Gulfstream G650",
      model: "Gulfstream G650",
      category: "business",
      size: "light",
      facts: { firstFlight: 2009, role: "Ultra-long-range business jet", wingspanM: 30.36, clue: "Large oval cabin windows and T-tail" },
    },
    {
      id: "an124",
      icao: "A124",
      manufacturer: "Antonov",
      family: "Antonov An-124",
      model: "Antonov An-124",
      category: "cargo",
      size: "widebody",
      facts: { firstFlight: 1982, role: "Strategic heavy airlifter", wingspanM: 73.3, clue: "High swept wings with four turbofans" },
    },
    {
      id: "concorde",
      icao: "CONC",
      manufacturer: "Aérospatiale/BAC",
      family: "Concorde",
      model: "Concorde",
      category: "historic",
      size: "narrowbody",
      facts: { firstFlight: 1969, role: "Supersonic airliner", wingspanM: 25.6, clue: "Ogival delta wing and droop snoot nose" },
    },
  ];

  const media: MediaAsset[] = [];
  for (const ac of aircraft) {
    for (let i = 1; i <= 3; i += 1) {
      media.push({
        id: `photo-${ac.id}-${i}`,
        aircraftId: ac.id,
        kind: "photo",
        src: `/media/photos/${ac.id}_${i}.webp`,
        width: 1200,
        height: 800,
        author: "Photographer",
        license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Test.jpg",
      });
    }
    if (ac.category === "commercial") {
      media.push({
        id: `illus-${ac.id}-1`,
        aircraftId: ac.id,
        kind: "illustration",
        src: `/media/illustrations/${ac.id}_1.webp`,
        width: 1200,
        height: 600,
        author: "Illustrator",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Test.png",
        adapted: true,
      });
    }
  }

  // Include one orphaned media entry to ensure filterPool ignores it safely
  media.push({
    id: "orphan-1",
    aircraftId: "does-not-exist",
    kind: "photo",
    src: "/media/photos/orphan.webp",
    width: 1200,
    height: 800,
    author: "Nobody",
    license: "CC0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Orphan.jpg",
  });

  return {
    generatedAt: "2026-01-01T00:00:00.000Z",
    aircraft,
    media,
  };
}

describe("filterPool & answer helpers", () => {
  const dataset = buildDataset();

  it("filters by mediaFilter and fleetFilter and skips orphaned media", () => {
    const all = filterPool(dataset, "all", "all");
    expect(all.some((item) => item.media.id === "orphan-1")).toBe(false);
    expect(all).toHaveLength(12 * 3 + 8);

    const photosOnly = filterPool(dataset, "photo", "all");
    expect(photosOnly.every((item) => item.media.kind === "photo")).toBe(true);
    expect(photosOnly).toHaveLength(36);

    const illusOnly = filterPool(dataset, "illustration", "all");
    expect(illusOnly.every((item) => item.media.kind === "illustration")).toBe(true);
    expect(illusOnly).toHaveLength(8);

    const widebody = filterPool(dataset, "photo", "widebody");
    expect(widebody.every((item) => item.aircraft.size === "widebody")).toBe(true);
    expect(countDistinctAnswers(widebody, "model")).toBe(5);

    const airbus = filterPool(dataset, "all", "Airbus");
    expect(airbus.every((item) => item.aircraft.manufacturer === "Airbus")).toBe(true);
    expect(countDistinctAnswers(airbus, "manufacturer")).toBe(1);
    expect(countDistinctAnswers(airbus, "model")).toBe(3);

    const military = filterPool(dataset, "photo", "military");
    expect(military).toHaveLength(3);
  });

  it("returns correct answer per difficulty", () => {
    const a350 = dataset.aircraft[0];
    expect(a350).toBeDefined();
    if (!a350) return;
    expect(getCorrectAnswer(a350, "manufacturer")).toBe("Airbus");
    expect(getCorrectAnswer(a350, "family")).toBe("Airbus A350");
    expect(getCorrectAnswer(a350, "model")).toBe("Airbus A350-900");
  });
});

describe("buildShuffledDeck", () => {
  const dataset = buildDataset();

  it("preserves all media items without mutation, avoids back-to-back manufacturer, and spaces same aircraft", () => {
    const pool = filterPool(dataset, "photo", "all");
    const snapshotIds = pool.map((i) => i.media.id);
    const rng = mulberry32(42);
    const shuffled = buildShuffledDeck(pool, rng);

    // Input not mutated
    expect(pool.map((i) => i.media.id)).toEqual(snapshotIds);

    // Exact 1-to-1 permutation of all media assets
    expect(shuffled).toHaveLength(pool.length);
    expect(new Set(shuffled.map((i) => i.media.id))).toEqual(new Set(snapshotIds));

    // Zero back-to-back same manufacturer on a balanced multi-manufacturer pool
    for (let i = 1; i < shuffled.length; i += 1) {
      const prev = shuffled[i - 1];
      const curr = shuffled[i];
      expect(prev && curr && prev.aircraft.manufacturer !== curr.aircraft.manufacturer).toBe(true);
      expect(prev && curr && prev.aircraft.id !== curr.aircraft.id).toBe(true);
    }

    // First round of 12 items covers all 12 distinct aircraft evenly (round-robin cycling)
    const firstTwelveAircraft = new Set(shuffled.slice(0, 12).map((item) => item.aircraft.id));
    expect(firstTwelveAircraft.size).toBe(12);
  });

  it("handles single-manufacturer and tiny pools without crashing", () => {
    const airbusOnly = filterPool(dataset, "photo", "Airbus");
    const shuffled = buildShuffledDeck(airbusOnly, mulberry32(99));
    expect(shuffled).toHaveLength(airbusOnly.length);
    for (let i = 1; i < shuffled.length; i += 1) {
      expect(shuffled[i]?.aircraft.id).not.toBe(shuffled[i - 1]?.aircraft.id);
    }

    expect(buildShuffledDeck([], mulberry32(1))).toEqual([]);
    const single: DeckItem[] = airbusOnly.slice(0, 1);
    expect(buildShuffledDeck(single, mulberry32(1))).toEqual(single);
  });
});

describe("generateChoices", () => {
  const dataset = buildDataset();

  it("prefers plausible same-category + same-size distractors in model difficulty", () => {
    const pool = filterPool(dataset, "photo", "all");
    const a350 = dataset.aircraft[0]!;
    const choices = generateChoices(a350, pool, "model", mulberry32(7));

    expect(choices).toHaveLength(4);
    expect(choices).toContain("Airbus A350-900");
    expect(new Set(choices).size).toBe(4);

    // All 4 commercial widebodies in fixture are A350-900, A330-300, B787-9, B777-300ER
    const commercialWidebodyModels = new Set([
      "Airbus A350-900",
      "Airbus A330-300",
      "Boeing 787-9",
      "Boeing 777-300ER",
    ]);
    for (const choice of choices) {
      expect(commercialWidebodyModels.has(choice)).toBe(true);
    }
  });

  it("falls back cleanly to other tiers when fewer than 3 same-tier distractors exist", () => {
    const pool = filterPool(dataset, "photo", "all");
    const f16 = dataset.aircraft.find((a) => a.id === "f16")!;
    const choices = generateChoices(f16, pool, "model", mulberry32(11));

    expect(choices).toHaveLength(4);
    expect(choices).toContain("F-16 Fighting Falcon");
    expect(new Set(choices).size).toBe(4);
  });

  it("never duplicates or infinite-loops when pool has fewer than 4 distinct answers", () => {
    const airbusPool = filterPool(dataset, "photo", "Airbus");
    const a350 = dataset.aircraft[0]!;

    const modelChoices = generateChoices(a350, airbusPool, "model", mulberry32(3));
    expect(modelChoices).toHaveLength(3);
    expect(new Set(modelChoices).size).toBe(3);
    expect(modelChoices).toContain("Airbus A350-900");

    const mfrChoices = generateChoices(a350, airbusPool, "manufacturer", mulberry32(3));
    expect(mfrChoices).toEqual(["Airbus"]);

    const emptyPoolChoices = generateChoices(a350, [], "model", mulberry32(3));
    expect(emptyPoolChoices).toEqual(["Airbus A350-900"]);
  });
});
