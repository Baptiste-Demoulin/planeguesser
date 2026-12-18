import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countDistinctAnswers, filterPool } from "../src/engine/deck";
import { getDailyDeck } from "../src/engine/prng";
import type { AircraftCategory, AircraftDataset, AircraftSize } from "../src/types/game";

const ALLOWED_CATEGORIES = new Set<AircraftCategory>([
  "commercial",
  "cargo",
  "military",
  "business",
  "historic",
]);

const ALLOWED_SIZES = new Set<AircraftSize>([
  "widebody",
  "narrowbody",
  "regional",
  "tactical",
  "light",
]);

const COMMERCIAL_LICENSE_WHITELIST = new Set([
  "CC0",
  "CC0 1.0",
  "PD",
  "Public domain",
  "CC BY 2.0",
  "CC BY 2.5",
  "CC BY 3.0",
  "CC BY 4.0",
  "CC BY-SA 2.0",
  "CC BY-SA 2.5",
  "CC BY-SA 3.0",
  "CC BY-SA 4.0",
  "FAL",
]);

const HTML_TAG_RE = /<[^>]+>/;

function validateDatasetInvariants(dataset: AircraftDataset): string[] {
  const errors: string[] = [];

  if (typeof dataset.generatedAt !== "string" || dataset.generatedAt.length === 0) {
    errors.push("generatedAt must be a non-empty ISO string");
  }
  if (!Array.isArray(dataset.aircraft) || dataset.aircraft.length === 0) {
    errors.push("aircraft array must be non-empty");
  }
  if (!Array.isArray(dataset.media) || dataset.media.length === 0) {
    errors.push("media array must be non-empty");
  }

  const aircraftIds = new Set<string>();
  for (const ac of dataset.aircraft) {
    if (aircraftIds.has(ac.id)) {
      errors.push(`Duplicate aircraft id: ${ac.id}`);
    }
    aircraftIds.add(ac.id);
    if (!ALLOWED_CATEGORIES.has(ac.category)) {
      errors.push(`Invalid category on ${ac.id}: ${String(ac.category)}`);
    }
    if (!ALLOWED_SIZES.has(ac.size)) {
      errors.push(`Invalid size on ${ac.id}: ${String(ac.size)}`);
    }
    if (!ac.manufacturer || !ac.family || !ac.model || !ac.icao) {
      errors.push(`Missing core text fields on ${ac.id}`);
    }
    if (
      !ac.facts ||
      typeof ac.facts.firstFlight !== "number" ||
      typeof ac.facts.wingspanM !== "number" ||
      !ac.facts.role ||
      !ac.facts.clue
    ) {
      errors.push(`Invalid facts on ${ac.id}`);
    }
  }

  const mediaIds = new Set<string>();
  const mediaSrcs = new Set<string>();
  for (const m of dataset.media) {
    if (mediaIds.has(m.id)) {
      errors.push(`Duplicate media id: ${m.id}`);
    }
    mediaIds.add(m.id);

    if (mediaSrcs.has(m.src)) {
      errors.push(`Duplicate media src: ${m.src}`);
    }
    mediaSrcs.add(m.src);

    if (!aircraftIds.has(m.aircraftId)) {
      errors.push(`Orphaned media ${m.id} referencing unknown aircraft ${m.aircraftId}`);
    }
    if (m.kind !== "photo" && m.kind !== "illustration") {
      errors.push(`Invalid media kind on ${m.id}: ${String(m.kind)}`);
    }
    if (!m.src.startsWith("/media/")) {
      errors.push(`Media src must start with /media/ on ${m.id}: ${m.src}`);
    }
    if (HTML_TAG_RE.test(m.author)) {
      errors.push(`HTML tags found in author for ${m.id}: ${m.author}`);
    }
    if (!COMMERCIAL_LICENSE_WHITELIST.has(m.license)) {
      errors.push(`Non-whitelisted license on ${m.id}: ${m.license}`);
    }
    if (!m.licenseUrl.startsWith("https://")) {
      errors.push(`Non-HTTPS licenseUrl on ${m.id}: ${m.licenseUrl}`);
    }
    if (!m.sourceUrl.startsWith("https://")) {
      errors.push(`Non-HTTPS sourceUrl on ${m.id}: ${m.sourceUrl}`);
    }
  }

  return errors;
}

describe("dataset schema & legal invariants", () => {
  it("rejects non-whitelisted licenses, HTML in author, and non-HTTPS URLs", () => {
    const badDataset: AircraftDataset = {
      generatedAt: "2026-01-01T00:00:00Z",
      aircraft: [
        {
          id: "test-1",
          icao: "T001",
          manufacturer: "Airbus",
          family: "Airbus A320",
          model: "Airbus A320",
          category: "commercial",
          size: "narrowbody",
          facts: { firstFlight: 1987, role: "Narrowbody", wingspanM: 35.8, clue: "Twinjet" },
        },
      ],
      media: [
        {
          id: "m-1",
          aircraftId: "test-1",
          kind: "photo",
          src: "/media/photos/p_001.webp",
          width: 1200,
          height: 800,
          author: '<a href="http://evil">Bad</a>',
          license: "CC BY-NC 4.0",
          licenseUrl: "http://insecure.example",
          sourceUrl: "javascript:alert(1)",
        },
      ],
    };

    const errors = validateDatasetInvariants(badDataset);
    expect(errors.length).toBeGreaterThanOrEqual(4);
  });

  const dataPath = path.resolve(process.cwd(), "src/data/aircraft.json");
  const hasGeneratedDataset = fs.existsSync(dataPath);

  it.skipIf(!hasGeneratedDataset)("validates generated src/data/aircraft.json", () => {
    const raw = fs.readFileSync(dataPath, "utf8");
    const dataset = JSON.parse(raw) as AircraftDataset;

    const errors = validateDatasetInvariants(dataset);
    expect(errors).toEqual([]);

    // Every major mode must have >= 4 distinct answers across all 3 difficulties
    for (const mediaFilter of ["all", "photo", "illustration"] as const) {
      const pool = filterPool(dataset, mediaFilter, "all");
      expect(pool.length).toBeGreaterThanOrEqual(4);
      for (const difficulty of ["manufacturer", "family", "model"] as const) {
        expect(countDistinctAnswers(pool, difficulty)).toBeGreaterThanOrEqual(4);
      }
    }

    // Daily deck produces 10 distinct aircraft on the real dataset
    const daily = getDailyDeck(dataset, "2026-06-15", 10);
    expect(daily).toHaveLength(10);
    expect(new Set(daily.map((d) => d.aircraft.id)).size).toBe(10);
  });
});
