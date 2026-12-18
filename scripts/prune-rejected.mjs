#!/usr/bin/env node
/**
 * Planeguesser Media Pruner
 *
 * Reads scripts/media-reviews.json, removes every item marked "incorrect" from
 * src/data/aircraft.json, deletes its WebP file under public/, appends its
 * Wikimedia Commons sourceUrl to scripts/rejected-urls.json (deduplicated),
 * drops any aircraft with 0 remaining media, and runs scripts/validate-data.mjs.
 *
 * Usage:
 *   PATH="/usr/local/bin:$PATH" npm run prune:media
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const DATA_PATH = path.join(ROOT, "src", "data", "aircraft.json");
const REVIEWS_PATH = path.join(ROOT, "scripts", "media-reviews.json");
const REJECTED_PATH = path.join(ROOT, "scripts", "rejected-urls.json");
const VALIDATE_PATH = path.join(ROOT, "scripts", "validate-data.mjs");
const PUBLIC_DIR = path.join(ROOT, "public");

function writeJsonAtomic(filePath, obj) {
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function pruneRejectedMedia() {
  if (!fs.existsSync(DATA_PATH)) {
    throw new Error(`Dataset not found at ${DATA_PATH}`);
  }

  const dataset = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  const reviews = fs.existsSync(REVIEWS_PATH)
    ? JSON.parse(fs.readFileSync(REVIEWS_PATH, "utf8"))
    : {};
  const existingRejected = fs.existsSync(REJECTED_PATH)
    ? JSON.parse(fs.readFileSync(REJECTED_PATH, "utf8"))
    : [];
  const rejectedSet = new Set(Array.isArray(existingRejected) ? existingRejected : []);

  const incorrectIds = new Set();
  for (const [mediaId, entry] of Object.entries(reviews)) {
    if (entry && entry.status === "incorrect") {
      incorrectIds.add(mediaId);
      if (typeof entry.sourceUrl === "string" && entry.sourceUrl.startsWith("https://")) {
        rejectedSet.add(entry.sourceUrl);
      }
    }
  }

  const keptMedia = [];
  let removedMediaCount = 0;
  let deletedFilesCount = 0;

  for (const asset of dataset.media) {
    if (incorrectIds.has(asset.id)) {
      removedMediaCount++;
      if (typeof asset.sourceUrl === "string" && asset.sourceUrl.startsWith("https://")) {
        rejectedSet.add(asset.sourceUrl);
      }
      const relSrc = asset.src.replace(/^\//, "");
      const absFile = path.resolve(PUBLIC_DIR, relSrc);
      if (absFile.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(absFile)) {
        fs.unlinkSync(absFile);
        deletedFilesCount++;
      }
      delete reviews[asset.id];
    } else {
      keptMedia.push(asset);
    }
  }

  // Also clean up any stale incorrect review IDs that were already absent from dataset
  for (const id of incorrectIds) {
    delete reviews[id];
  }

  const remainingAircraftIds = new Set(keptMedia.map((m) => m.aircraftId));
  const keptAircraft = dataset.aircraft.filter((a) => remainingAircraftIds.has(a.id));
  const removedAircraftCount = dataset.aircraft.length - keptAircraft.length;

  const updatedDataset = {
    generatedAt: new Date().toISOString(),
    aircraft: keptAircraft,
    media: keptMedia,
  };

  writeJsonAtomic(DATA_PATH, updatedDataset);
  writeJsonAtomic(REJECTED_PATH, [...rejectedSet].sort());
  writeJsonAtomic(REVIEWS_PATH, reviews);

  let validationOutput = "";
  let validationPassed = false;
  try {
    validationOutput = execFileSync(process.execPath, [VALIDATE_PATH], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    validationPassed = true;
  } catch (err) {
    validationOutput = (err.stdout || "") + (err.stderr || err.message || "");
    validationPassed = false;
  }

  return {
    removedMediaCount,
    deletedFilesCount,
    removedAircraftCount,
    rejectedUrlsTotal: rejectedSet.size,
    remainingMediaCount: keptMedia.length,
    remainingAircraftCount: keptAircraft.length,
    validationPassed,
    validationOutput: validationOutput.trim(),
  };
}

// Execute CLI when invoked directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    const result = pruneRejectedMedia();
    console.log("=== PRUNE SUMMARY ===");
    console.log(`Removed media assets:   ${result.removedMediaCount} (${result.deletedFilesCount} WebP files deleted)`);
    console.log(`Removed empty aircraft: ${result.removedAircraftCount}`);
    console.log(`Blacklisted URLs total: ${result.rejectedUrlsTotal}`);
    console.log(`Remaining dataset:      ${result.remainingAircraftCount} aircraft, ${result.remainingMediaCount} assets`);
    console.log("\n=== VALIDATION ===");
    console.log(result.validationOutput);
    if (!result.validationPassed) {
      process.exit(1);
    }
  } catch (err) {
    console.error("PRUNE FAILED:", err.message);
    process.exit(1);
  }
}
