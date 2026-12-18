#!/usr/bin/env node
/**
 * Planeguesser Dataset & Media Integrity Auditor
 *
 * Audits src/data/aircraft.json and public/media/* for:
 *  - Schema completeness & referential integrity
 *  - Valid WebP binaries > 2KB on disk for every asset
 *  - Strict commercial license whitelist (zero NC/ND/Fair Use/GFDL-only)
 *  - Zero HTML tags in author (XSS prevention)
 *  - Valid https:// URLs for sourceUrl and licenseUrl
 *  - No duplicate asset IDs, aircraft IDs, or src paths
 *  - Opaque anti-spoiler filenames
 *  - Playability invariants: >= 4 distinct manufacturers, families, and models
 *    across "all", "photo", and "illustration" media modes.
 *
 * Exits non-zero on any failure.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const DATA_PATH = path.join(ROOT, "src", "data", "aircraft.json");
const PUBLIC_DIR = path.join(ROOT, "public");

const ALLOWED_LICENSES = new Set([
  "CC0",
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

const ALLOWED_CATEGORIES = new Set(["commercial", "cargo", "military", "business", "historic"]);
const ALLOWED_SIZES = new Set(["widebody", "narrowbody", "regional", "tactical", "light"]);
const ALLOWED_KINDS = new Set(["photo", "illustration"]);
const HTML_TAG_RE = /<[^>]*>/;
const OPAQUE_SRC_RE = /^\/media\/(photos\/p_\d{3,4}_[a-f0-9]{8}|illustrations\/i_\d{3,4}_[a-f0-9]{8})\.webp$/;

function isValidWebp(buf) {
  return (
    buf.length > 2048 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

function main() {
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(DATA_PATH)) {
    console.error(`FAIL: Dataset file not found at ${DATA_PATH}`);
    process.exit(1);
  }

  let dataset;
  try {
    dataset = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  } catch (err) {
    console.error(`FAIL: Invalid JSON in ${DATA_PATH}: ${err.message}`);
    process.exit(1);
  }

  if (typeof dataset.generatedAt !== "string" || Number.isNaN(Date.parse(dataset.generatedAt))) {
    errors.push("Dataset missing valid ISO generatedAt timestamp");
  }
  if (!Array.isArray(dataset.aircraft) || dataset.aircraft.length === 0) {
    errors.push("Dataset missing non-empty aircraft[] array");
  }
  if (!Array.isArray(dataset.media) || dataset.media.length === 0) {
    errors.push("Dataset missing non-empty media[] array");
  }

  if (errors.length > 0) {
    for (const e of errors) console.error(`FAIL: ${e}`);
    process.exit(1);
  }

  // 1. Validate aircraft entries
  const aircraftById = new Map();
  for (const a of dataset.aircraft) {
    if (!a.id || typeof a.id !== "string") {
      errors.push(`Aircraft missing valid string id: ${JSON.stringify(a)}`);
      continue;
    }
    if (aircraftById.has(a.id)) {
      errors.push(`Duplicate aircraft id: ${a.id}`);
      continue;
    }
    aircraftById.set(a.id, a);

    for (const field of ["icao", "manufacturer", "family", "model"]) {
      if (typeof a[field] !== "string" || !a[field].trim()) {
        errors.push(`Aircraft ${a.id} missing non-empty ${field}`);
      }
    }
    if (!ALLOWED_CATEGORIES.has(a.category)) {
      errors.push(`Aircraft ${a.id} has invalid category: ${a.category}`);
    }
    if (!ALLOWED_SIZES.has(a.size)) {
      errors.push(`Aircraft ${a.id} has invalid size: ${a.size}`);
    }
    if (!a.facts || typeof a.facts !== "object") {
      errors.push(`Aircraft ${a.id} missing facts object`);
    } else {
      if (typeof a.facts.firstFlight !== "number" || a.facts.firstFlight < 1903 || a.facts.firstFlight > 2030) {
        errors.push(`Aircraft ${a.id} invalid facts.firstFlight: ${a.facts.firstFlight}`);
      }
      if (typeof a.facts.wingspanM !== "number" || a.facts.wingspanM <= 0 || a.facts.wingspanM > 150) {
        errors.push(`Aircraft ${a.id} invalid facts.wingspanM: ${a.facts.wingspanM}`);
      }
      if (typeof a.facts.role !== "string" || !a.facts.role.trim()) {
        errors.push(`Aircraft ${a.id} missing facts.role`);
      }
      if (typeof a.facts.clue !== "string" || !a.facts.clue.trim()) {
        errors.push(`Aircraft ${a.id} missing facts.clue`);
      }
    }
  }

  // 2. Validate media entries
  const seenMediaIds = new Set();
  const seenSrcs = new Set();
  const mediaCountByAircraft = new Map();
  let totalBytes = 0;

  for (const m of dataset.media) {
    if (!m.id || typeof m.id !== "string") {
      errors.push(`Media missing valid string id`);
      continue;
    }
    if (seenMediaIds.has(m.id)) {
      errors.push(`Duplicate media id: ${m.id}`);
    }
    seenMediaIds.add(m.id);

    if (!aircraftById.has(m.aircraftId)) {
      errors.push(`Media ${m.id} references unknown aircraftId: ${m.aircraftId}`);
    } else {
      mediaCountByAircraft.set(m.aircraftId, (mediaCountByAircraft.get(m.aircraftId) || 0) + 1);
    }

    if (!ALLOWED_KINDS.has(m.kind)) {
      errors.push(`Media ${m.id} has invalid kind: ${m.kind}`);
    }

    if (typeof m.src !== "string" || !OPAQUE_SRC_RE.test(m.src)) {
      errors.push(`Media ${m.id} has non-opaque or invalid src: ${m.src}`);
    } else {
      if (seenSrcs.has(m.src)) {
        errors.push(`Duplicate media src: ${m.src}`);
      }
      seenSrcs.add(m.src);

      const diskPath = path.join(PUBLIC_DIR, m.src.replace(/^\//, ""));
      if (!fs.existsSync(diskPath)) {
        errors.push(`Media ${m.id} file missing on disk: ${diskPath}`);
      } else {
        const buf = fs.readFileSync(diskPath);
        totalBytes += buf.length;
        if (!isValidWebp(buf)) {
          errors.push(`Media ${m.id} is not a valid WebP > 2KB (${buf.length} bytes): ${m.src}`);
        }
      }
    }

    if (typeof m.width !== "number" || m.width < 200 || typeof m.height !== "number" || m.height < 200) {
      errors.push(`Media ${m.id} has invalid dimensions: ${m.width}x${m.height}`);
    }

    if (typeof m.author !== "string" || !m.author.trim()) {
      errors.push(`Media ${m.id} missing non-empty author`);
    } else if (HTML_TAG_RE.test(m.author) || m.author.includes("<") || m.author.includes(">")) {
      errors.push(`Media ${m.id} author contains HTML/angle brackets: ${m.author}`);
    }

    if (!ALLOWED_LICENSES.has(m.license)) {
      errors.push(`Media ${m.id} has non-whitelisted license: ${m.license}`);
    }

    if (typeof m.licenseUrl !== "string" || !m.licenseUrl.startsWith("https://")) {
      errors.push(`Media ${m.id} licenseUrl must start with https:// (got: ${m.licenseUrl})`);
    }

    if (typeof m.sourceUrl !== "string" || !m.sourceUrl.startsWith("https://")) {
      errors.push(`Media ${m.id} sourceUrl must start with https:// (got: ${m.sourceUrl})`);
    }
  }

  // 3. Ensure every aircraft in aircraft[] has >= 1 media item
  for (const a of dataset.aircraft) {
    if (!mediaCountByAircraft.get(a.id)) {
      errors.push(`Aircraft ${a.id} has 0 media assets`);
    }
  }

  // 4. Verify no orphan files under public/media/photos or public/media/illustrations
  for (const sub of ["photos", "illustrations"]) {
    const dir = path.join(PUBLIC_DIR, "media", sub);
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        const expectedSrc = `/media/${sub}/${file}`;
        if (!seenSrcs.has(expectedSrc)) {
          warnings.push(`Orphan file in public${expectedSrc} not referenced in aircraft.json`);
        }
      }
    }
  }

  // 5. Verify every major media mode ("all", "photo", "illustration") has >= 4 distinct
  //    manufacturers, families, and models
  for (const mode of ["all", "photo", "illustration"]) {
    const modeMedia =
      mode === "all" ? dataset.media : dataset.media.filter((m) => m.kind === mode);
    const mfrs = new Set();
    const families = new Set();
    const models = new Set();
    for (const m of modeMedia) {
      const a = aircraftById.get(m.aircraftId);
      if (!a) continue;
      mfrs.add(a.manufacturer);
      families.add(a.family);
      models.add(a.model);
    }
    if (mfrs.size < 4) errors.push(`Mode "${mode}" has only ${mfrs.size} manufacturers (need >= 4)`);
    if (families.size < 4) errors.push(`Mode "${mode}" has only ${families.size} families (need >= 4)`);
    if (models.size < 4) errors.push(`Mode "${mode}" has only ${models.size} models (need >= 4)`);
  }

  const photoCount = dataset.media.filter((m) => m.kind === "photo").length;
  const illusCount = dataset.media.filter((m) => m.kind === "illustration").length;

  if (dataset.media.length < 100) {
    errors.push(`Total media count ${dataset.media.length} is below minimum threshold of 100`);
  }
  if (illusCount < 25) {
    errors.push(`Illustration count ${illusCount} is below minimum threshold of 25`);
  }

  for (const w of warnings) console.warn(`WARN: ${w}`);

  if (errors.length > 0) {
    console.error(`\nVALIDATION FAILED with ${errors.length} error(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log("VALIDATION PASSED!");
  console.log(`  Aircraft models: ${dataset.aircraft.length}`);
  console.log(`  Photos:          ${photoCount}`);
  console.log(`  Illustrations:   ${illusCount}`);
  console.log(`  Total assets:    ${dataset.media.length}`);
  console.log(`  Total disk size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
}

main();
