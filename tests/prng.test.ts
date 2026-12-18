import { describe, expect, it } from "vitest";
import {
  getDailyDeck,
  getDailyNumber,
  getTodayUtcString,
  getYesterdayUtcString,
  hashString,
  mulberry32,
} from "../src/engine/prng";
import type { Aircraft, AircraftDataset, MediaAsset } from "../src/types/game";

function makeFixtureDataset(count = 16): AircraftDataset {
  const manufacturers = ["Airbus", "Boeing", "Embraer", "Bombardier"];
  const aircraft: Aircraft[] = [];
  const media: MediaAsset[] = [];

  for (let i = 0; i < count; i += 1) {
    const manufacturer = manufacturers[i % manufacturers.length] ?? "Airbus";
    const id = `ac-${String(i + 1).padStart(2, "0")}`;
    aircraft.push({
      id,
      icao: `A${String(i + 100)}`,
      manufacturer,
      family: `${manufacturer} F${i + 1}`,
      model: `${manufacturer} M${i + 1}`,
      category: "commercial",
      size: i % 2 === 0 ? "widebody" : "narrowbody",
      facts: {
        firstFlight: 1990 + i,
        role: "Commercial airliner",
        wingspanM: 35 + i,
        clue: "Twin-engine jetliner",
      },
    });

    // Give every aircraft 2 photos
    for (let p = 1; p <= 2; p += 1) {
      media.push({
        id: `p-${id}-${p}`,
        aircraftId: id,
        kind: "photo",
        src: `/media/photos/p_${id}_${p}.webp`,
        width: 1200,
        height: 800,
        author: "Test Photographer",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Example.jpg",
      });
    }

    // Give half the aircraft an illustration as well
    if (i % 2 === 0) {
      media.push({
        id: `i-${id}-1`,
        aircraftId: id,
        kind: "illustration",
        src: `/media/illustrations/i_${id}_1.webp`,
        width: 1200,
        height: 600,
        author: "Test Illustrator",
        license: "CC BY-SA 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Example.png",
        adapted: true,
      });
    }
  }

  return {
    generatedAt: "2026-01-01T00:00:00.000Z",
    aircraft,
    media,
  };
}

describe("hashString (FNV-1a 32-bit)", () => {
  it("produces standard FNV-1a unsigned 32-bit hashes", () => {
    expect(hashString("")).toBe(0x811c9dc5);
    expect(hashString("a")).toBe(0xe40c292c);
    expect(hashString("foobar")).toBe(0xbf9cf968);
  });

  it("is deterministic and always non-negative uint32", () => {
    const samples = ["2026-05-01", "planeguesser", "Airbus A350-900", "✈️"];
    for (const sample of samples) {
      const h1 = hashString(sample);
      const h2 = hashString(sample);
      expect(h1).toBe(h2);
      expect(Number.isInteger(h1)).toBe(true);
      expect(h1).toBeGreaterThanOrEqual(0);
      expect(h1).toBeLessThanOrEqual(0xffffffff);
    }
  });
});

describe("mulberry32", () => {
  it("is deterministic for the same seed and produces values in [0, 1)", () => {
    const rngA = mulberry32(123456);
    const rngB = mulberry32(123456);
    const rngC = mulberry32(654321);

    const seqA = Array.from({ length: 50 }, () => rngA());
    const seqB = Array.from({ length: 50 }, () => rngB());
    const seqC = Array.from({ length: 50 }, () => rngC());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("UTC date helpers & getDailyNumber", () => {
  it("formats UTC today and yesterday across month and year boundaries", () => {
    const newYearUtc = new Date("2026-01-01T00:30:00.000Z");
    expect(getTodayUtcString(newYearUtc)).toBe("2026-01-01");
    expect(getYesterdayUtcString(newYearUtc)).toBe("2025-12-31");

    const marchFirstLeap = new Date("2028-03-01T23:59:59.000Z");
    expect(getTodayUtcString(marchFirstLeap)).toBe("2028-03-01");
    expect(getYesterdayUtcString(marchFirstLeap)).toBe("2028-02-29");
  });

  it("computes daily number >= 1 starting from 2026-01-01 UTC", () => {
    expect(getDailyNumber(new Date("2025-12-15T12:00:00.000Z"))).toBe(1);
    expect(getDailyNumber(new Date("2026-01-01T00:00:00.000Z"))).toBe(1);
    expect(getDailyNumber(new Date("2026-01-01T23:59:59.000Z"))).toBe(1);
    expect(getDailyNumber(new Date("2026-01-02T00:00:00.000Z"))).toBe(2);
    expect(getDailyNumber(new Date("2026-01-31T12:00:00.000Z"))).toBe(31);
  });
});

describe("getDailyDeck", () => {
  it("deterministically returns 10 distinct aircraft mixing photos and illustrations", () => {
    const dataset = makeFixtureDataset(20);
    const deck1 = getDailyDeck(dataset, "2026-06-15", 10);
    const deck2 = getDailyDeck(dataset, "2026-06-15", 10);
    const deckNextDay = getDailyDeck(dataset, "2026-06-16", 10);

    expect(deck1).toHaveLength(10);
    expect(deck1).toEqual(deck2);
    expect(deck1.map((d) => d.media.id)).not.toEqual(deckNextDay.map((d) => d.media.id));

    // Zero duplicate aircraft models
    const uniqueAircraftIds = new Set(deck1.map((d) => d.aircraft.id));
    expect(uniqueAircraftIds.size).toBe(10);

    // Includes both photos and illustrations when available
    const photoCount = deck1.filter((d) => d.media.kind === "photo").length;
    const illusCount = deck1.filter((d) => d.media.kind === "illustration").length;
    expect(photoCount).toBeGreaterThan(0);
    expect(illusCount).toBeGreaterThan(0);
  });

  it("is invariant to input media array ordering", () => {
    const dataset = makeFixtureDataset(15);
    const reversedDataset: AircraftDataset = {
      ...dataset,
      aircraft: dataset.aircraft.slice().reverse(),
      media: dataset.media.slice().reverse(),
    };

    const deckA = getDailyDeck(dataset, "2026-07-04", 10);
    const deckB = getDailyDeck(reversedDataset, "2026-07-04", 10);
    expect(deckA).toEqual(deckB);
  });

  it("handles small datasets and zero count gracefully", () => {
    const small = makeFixtureDataset(4);
    expect(getDailyDeck(small, "2026-05-01", 10)).toHaveLength(4);
    expect(getDailyDeck(small, "2026-05-01", 0)).toEqual([]);
    expect(
      getDailyDeck({ generatedAt: "", aircraft: [], media: [] }, "2026-05-01", 10)
    ).toEqual([]);
  });
});
