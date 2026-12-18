#!/usr/bin/env node
/**
 * Planeguesser Media Ingestion Pipeline
 *
 * Fetches strictly commercially-licensed aircraft photos and uniform technical
 * orthographic illustrations from Wikimedia Commons, respects persistent user
 * rejections in scripts/rejected-urls.json, processes and converts assets to
 * stripped, optimized WebP with opaque anti-spoiler filenames, and writes
 * src/data/aircraft.json.
 *
 * Modes:
 *   node scripts/fetch-media.mjs            Full clean rebuild of all media
 *   node scripts/fetch-media.mjs --expand   Keep existing verified photos,
 *                                           refresh illustrations, and fetch
 *                                           new photos up to targetPhotos
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const SEED_PATH = path.join(ROOT, "scripts", "catalog-seed.json");
const REJECTED_PATH = path.join(ROOT, "scripts", "rejected-urls.json");
const DATA_OUT_PATH = path.join(ROOT, "src", "data", "aircraft.json");
const PHOTOS_DIR = path.join(ROOT, "public", "media", "photos");
const ILLUS_DIR = path.join(ROOT, "public", "media", "illustrations");

const USER_AGENT =
  "PlaneguesserMediaBuilder/1.0 (https://github.com/Baptiste-Demoulin/planeguesser)";

// Strict commercial license whitelist (matches validate-data.mjs)
const LICENSE_WHITELIST = new Map([
  ["cc0", { canonical: "CC0", defaultUrl: "https://creativecommons.org/publicdomain/zero/1.0/" }],
  ["cc0 1.0", { canonical: "CC0", defaultUrl: "https://creativecommons.org/publicdomain/zero/1.0/" }],
  ["cc0-1.0", { canonical: "CC0", defaultUrl: "https://creativecommons.org/publicdomain/zero/1.0/" }],
  ["pd", { canonical: "PD", defaultUrl: "https://commons.wikimedia.org/wiki/Commons:Licensing#Public_domain" }],
  ["public domain", { canonical: "Public domain", defaultUrl: "https://commons.wikimedia.org/wiki/Commons:Licensing#Public_domain" }],
  ["cc by 2.0", { canonical: "CC BY 2.0", defaultUrl: "https://creativecommons.org/licenses/by/2.0/" }],
  ["cc-by-2.0", { canonical: "CC BY 2.0", defaultUrl: "https://creativecommons.org/licenses/by/2.0/" }],
  ["cc by 2.5", { canonical: "CC BY 2.5", defaultUrl: "https://creativecommons.org/licenses/by/2.5/" }],
  ["cc-by-2.5", { canonical: "CC BY 2.5", defaultUrl: "https://creativecommons.org/licenses/by/2.5/" }],
  ["cc by 3.0", { canonical: "CC BY 3.0", defaultUrl: "https://creativecommons.org/licenses/by/3.0/" }],
  ["cc-by-3.0", { canonical: "CC BY 3.0", defaultUrl: "https://creativecommons.org/licenses/by/3.0/" }],
  ["cc by 4.0", { canonical: "CC BY 4.0", defaultUrl: "https://creativecommons.org/licenses/by/4.0/" }],
  ["cc-by-4.0", { canonical: "CC BY 4.0", defaultUrl: "https://creativecommons.org/licenses/by/4.0/" }],
  ["cc by-sa 2.0", { canonical: "CC BY-SA 2.0", defaultUrl: "https://creativecommons.org/licenses/by-sa/2.0/" }],
  ["cc-by-sa-2.0", { canonical: "CC BY-SA 2.0", defaultUrl: "https://creativecommons.org/licenses/by-sa/2.0/" }],
  ["cc by-sa 2.5", { canonical: "CC BY-SA 2.5", defaultUrl: "https://creativecommons.org/licenses/by-sa/2.5/" }],
  ["cc-by-sa-2.5", { canonical: "CC BY-SA 2.5", defaultUrl: "https://creativecommons.org/licenses/by-sa/2.5/" }],
  ["cc by-sa 3.0", { canonical: "CC BY-SA 3.0", defaultUrl: "https://creativecommons.org/licenses/by-sa/3.0/" }],
  ["cc-by-sa-3.0", { canonical: "CC BY-SA 3.0", defaultUrl: "https://creativecommons.org/licenses/by-sa/3.0/" }],
  ["cc by-sa 4.0", { canonical: "CC BY-SA 4.0", defaultUrl: "https://creativecommons.org/licenses/by-sa/4.0/" }],
  ["cc-by-sa-4.0", { canonical: "CC BY-SA 4.0", defaultUrl: "https://creativecommons.org/licenses/by-sa/4.0/" }],
  ["fal", { canonical: "FAL", defaultUrl: "https://artlibre.org/licence/lal/en/" }],
]);

const FORBIDDEN_LICENSE_RE =
  /\b(nc|nd|fair\s*use|copyright|gfdl|all\s*rights\s*reserved|non-?commercial|no-?deriv)\b/i;

// Strict negative filter eliminating non-aircraft, interior, part-only, people, badge, terminal, and model shots
const PHOTO_EXCLUDE_RE =
  /\b(cockpit|flight\s*deck|cabin|interior|seat|seats|seating|galley|lavatory|toilet|wing\s*view|wing\.|from\s*window|out\s*the\s*window|through\s*window|over\s*the\s*wing|tail|tailfin|vertical\s*stabilizer|rudder|engine|nacelle|turbine|fan\s*blade|landing\s*gear|nose|main\s*gear|wheel\s*well|undercarriage|tire|tyre|crash|wreck|wreckage|accident|incident|disaster|fire|burning|destroyed|damaged|scrap|scrapped|boneyard|graveyard|model|modelo|scale|toy|miniature|diecast|die-cast|lego|plastic|mockup|mock-up|diorama|simulator|fsx|x-plane|msfs|screenshot|render|cgi|logo|badge|emblem|patch|insignia|seal|coat\s*of\s*arms|flag|crest|roundel|diagram|drawing|3-?view|blueprint|schematic|chart|map|aerial\s*view\s*of\s*airport|satellite|overview|terminal\s*building|terminal\s*interior|concourse|departure\s*hall|check-?in|control\s*tower|runway\s*map|apron\s*map|poster|brochure|stamp|postcard|book\s*cover|painting|artwork|sketch|silhouette|v1\.0|v1\.1|cutaway|cross\s*section|layout|route\s*map|floorplan|cabin\s*crew|instrument|panel|overhead|yoke|throttle|pedestal|cargo\s*hold|exit\s*door|airstairs|assembly\s*line|production\s*line|under\s*construction|radome|close-?up|detail|plaque|sign|monument|memorial|statue|gate\s*guard|museum\s*interior|exhibit|empennage|wingtip|sharklet|winglet|boarding|passengers|crew|pilot|stewardess|portrait|people|crowd|group\s*photo|safety\s*card|menu|ticket|rc\s*plane|radio\s*control|fini-?flight|handshake|ceremony|marines|soldier|officer|chief\s*of\s*staff|hug|hugging|briefing|speech|podium|graduation|retirement|award|medal|mechanic|technician|catering\s*truck|fire\s*truck|baggage\s*cart|teeny|watermark|formation\s*with|comparison|\bvs\b)\b/i;

const MULTI_PLANE_TITLE_RE = /\b(and\s+(?:a|an|the|klm|lufthansa|boeing|airbus|f-?\d+|su-?\d+|mig-?\d+|b-?\d+|c-?\d+|aquiline)|formation\s+with|swallowing)\b/i;
const PHOTO_EXT_RE = /\.(jpe?g|png)$/i;

const SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastApiCall = 0;
let lastDownloadCall = 0;

function loadRejectedUrls() {
  if (!fs.existsSync(REJECTED_PATH)) return new Set();
  try {
    const raw = JSON.parse(fs.readFileSync(REJECTED_PATH, "utf8"));
    return new Set(Array.isArray(raw) ? raw.filter((u) => typeof u === "string") : []);
  } catch {
    return new Set();
  }
}

async function fetchWithRetry(url, { isDownload = false, maxRetries = 5 } = {}) {
  const minGap = isDownload ? 210 : 120;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const now = Date.now();
    const last = isDownload ? lastDownloadCall : lastApiCall;
    const wait = Math.max(0, last + minGap - now);
    if (wait > 0) await SLEEP(wait);
    if (isDownload) lastDownloadCall = Date.now();
    else lastApiCall = Date.now();

    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: isDownload ? "image/*,*/*;q=0.8" : "application/json",
        },
        signal: AbortSignal.timeout(25000),
      });

      if (res.status === 429 || res.status === 503 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const backoff =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : Math.min(15000, 1200 * Math.pow(2, attempt - 1));
        console.warn(`  [HTTP ${res.status}] retry ${attempt}/${maxRetries} in ${backoff}ms...`);
        await SLEEP(backoff);
        continue;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return res;
    } catch (err) {
      if (attempt === maxRetries) throw err;
      const backoff = Math.min(10000, 1000 * attempt);
      await SLEEP(backoff);
    }
  }
  throw new Error(`Failed after ${maxRetries} retries: ${url}`);
}

async function commonsApi(params) {
  const qs = new URLSearchParams({
    format: "json",
    origin: "*",
    ...params,
  });
  const url = `https://commons.wikimedia.org/w/api.php?${qs.toString()}`;
  const res = await fetchWithRetry(url, { isDownload: false });
  return res.json();
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function sanitizePlainText(raw, fallback = "Wikimedia Commons contributor") {
  if (!raw || typeof raw !== "string") return fallback;
  const noTags = raw.replace(/<[^>]*>/g, " ");
  const decoded = decodeHtmlEntities(noTags)
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!decoded) return fallback;
  return decoded.length > 120 ? `${decoded.slice(0, 117).trim()}...` : decoded;
}

function validateAndNormalizeLicense(extmeta) {
  const shortNameRaw = extmeta?.LicenseShortName?.value || "";
  const licenseRaw = extmeta?.License?.value || "";
  const usageTermsRaw = extmeta?.UsageTerms?.value || "";
  const urlRaw = extmeta?.LicenseUrl?.value || "";

  if (
    FORBIDDEN_LICENSE_RE.test(shortNameRaw) ||
    FORBIDDEN_LICENSE_RE.test(licenseRaw) ||
    FORBIDDEN_LICENSE_RE.test(usageTermsRaw)
  ) {
    return null;
  }

  const normalizedKey = shortNameRaw
    .trim()
    .toLowerCase()
    .replace(
      /\s+(?:unported|generic|de|fr|nl|at|ch|uk|us|ca|au|jp|es|it|pl|se|no|br|il|tw|za|kr|cn)$/i,
      ""
    )
    .replace(/\s+/g, " ");

  let match = LICENSE_WHITELIST.get(normalizedKey);
  if (!match && /^pd[-_\s]?/i.test(shortNameRaw.trim())) {
    match = LICENSE_WHITELIST.get("public domain");
  }
  if (!match && /^cc0/i.test(shortNameRaw.trim())) {
    match = LICENSE_WHITELIST.get("cc0");
  }
  if (!match) return null;

  let licenseUrl = (urlRaw || "").trim();
  if (licenseUrl.startsWith("http://creativecommons.org/")) {
    licenseUrl = licenseUrl.replace("http://", "https://");
  } else if (licenseUrl.startsWith("http://artlibre.org/")) {
    licenseUrl = licenseUrl.replace("http://", "https://");
  }
  if (!licenseUrl.startsWith("https://")) {
    licenseUrl = match.defaultUrl;
  }

  return {
    license: match.canonical,
    licenseUrl,
  };
}

function shortHash(str) {
  return crypto.createHash("sha256").update(str).digest("hex").slice(0, 8);
}

async function listCategoryFiles(categoryTitle, limit = 55) {
  const data = await commonsApi({
    action: "query",
    list: "categorymembers",
    cmtitle: categoryTitle,
    cmtype: "file",
    cmlimit: String(limit),
  });
  return (data.query?.categorymembers || []).map((m) => m.title);
}

const SUBCAT_EXCLUDE_RE =
  /\b(interior|cockpit|cabin|model|models|crash|accident|incident|video|videos|diagram|drawing|engine|engines|wing|wings|tail|seat|seats|detail|details|part|parts|scrap|wreck|damaged|broken|boneyard|museum|mockup|sim|construction|assembly|gear|wheel|nose|door|galley|lavatory|cargo\s*hold|by\s*location|by\s*year|by\s*airport|by\s*registration|by\s*country)\b/i;

async function listCategorySubcats(categoryTitle, limit = 25) {
  const data = await commonsApi({
    action: "query",
    list: "categorymembers",
    cmtitle: categoryTitle,
    cmtype: "subcat",
    cmlimit: String(limit),
  });
  return (data.query?.categorymembers || [])
    .map((m) => m.title)
    .filter((t) => !SUBCAT_EXCLUDE_RE.test(t));
}

async function searchCommonsFiles(query, limit = 35) {
  const data = await commonsApi({
    action: "query",
    list: "search",
    srnamespace: "6",
    srsearch: query,
    srlimit: String(limit),
  });
  return (data.query?.search || []).map((s) => s.title);
}

async function fetchImageInfoBatch(titles, thumbWidth = 1280) {
  const results = [];
  for (let i = 0; i < titles.length; i += 25) {
    const chunk = titles.slice(i, i + 25);
    if (chunk.length === 0) continue;
    const data = await commonsApi({
      action: "query",
      titles: chunk.join("|"),
      prop: "imageinfo",
      iiprop: "url|size|mime|extmetadata",
      iiurlwidth: String(thumbWidth),
    });
    const pages = Object.values(data.query?.pages || {});
    for (const page of pages) {
      if (page.missing !== undefined || !page.imageinfo?.[0]) continue;
      results.push({ title: page.title, info: page.imageinfo[0] });
    }
  }
  return results;
}

function buildRelevanceTokens(aircraft) {
  const tokens = new Set();
  const raw = [aircraft.model, aircraft.family, aircraft.icao].join(" ");
  for (const part of raw.split(/[\s/]+/)) {
    const clean = part.replace(/[^a-zA-Z0-9-]/g, "");
    if (clean.length >= 2) tokens.add(clean.toLowerCase());
  }
  // Remove overly generic words
  for (const generic of ["airbus", "boeing", "embraer", "bombardier", "lockheed", "martin", "douglas", "mcdonnell", "dassault", "saab", "cessna", "antonov", "de", "havilland", "canada", "general", "dynamics", "fairchild", "republic", "british", "aerospace", "northrop", "grumman", "bell", "north", "american", "max"]) {
    tokens.delete(generic);
  }
  return [...tokens];
}

function scorePhotoCandidate(title, info, aircraft, { fromCategory = false, rejectedUrls = new Set() } = {}) {
  const ext = info.extmetadata || {};
  const mime = (info.mime || "").toLowerCase();
  if (mime !== "image/jpeg" && mime !== "image/png") return null;

  const w = Number(info.width || 0);
  const h = Number(info.height || 0);
  if (w < 800 || h < 450) return null;

  const aspect = w / h;
  if (aspect < 1.15 || aspect > 2.4) return null;

  const lic = validateAndNormalizeLicense(ext);
  if (!lic) return null;

  const sourceUrl = (info.descriptionurl || "").trim();
  if (!sourceUrl.startsWith("https://")) return null;
  if (rejectedUrls.has(sourceUrl)) return null;

  const descText = sanitizePlainText(ext.ImageDescription?.value || "", "");
  const objName = sanitizePlainText(ext.ObjectName?.value || "", "");
  const combinedText = `${title} ${descText} ${objName}`;
  if (PHOTO_EXCLUDE_RE.test(combinedText)) return null;
  if (MULTI_PLANE_TITLE_RE.test(title.replace(/_/g, " "))) return null;

  // Prevent closely related variants from leaking into each other
  const lcTitle = title.toLowerCase();
  if (aircraft.id === "airbus-a320" && /a320neo|a320-2[57]\d/.test(lcTitle)) return null;
  if (aircraft.id === "airbus-a310" && /a300/.test(lcTitle)) return null;
  if (aircraft.id === "airbus-beluga" && /beluga\s*xl|a330-743/.test(lcTitle)) return null;
  if (aircraft.id === "boeing-747-400" && /dreamlifter|747-409\(lcf\)|large\s*cargo\s*freighter/.test(lcTitle)) return null;
  if (aircraft.id === "boeing-747-8f" && /dreamlifter|lcf/.test(lcTitle)) return null;
  if (aircraft.id === "fokker-100" && /fokker\s*50|fokker\s*70/.test(lcTitle)) return null;
  if (aircraft.id === "fokker-50" && /fokker\s*100|fokker\s*70/.test(lcTitle)) return null;

  // Require positive aircraft token relevance
  const relevanceTokens = buildRelevanceTokens(aircraft);
  const combinedLc = combinedText.toLowerCase();
  const hasModelToken = relevanceTokens.some((tok) => combinedLc.includes(tok));
  if (!fromCategory && !hasModelToken) return null;

  const author = sanitizePlainText(
    ext.Artist?.value || ext.Credit?.value || "",
    "Wikimedia Commons contributor"
  );

  let score = fromCategory ? 15 : 0;
  if (hasModelToken) score += 16;
  if (aspect >= 1.3 && aspect <= 1.85) score += 22;
  if (w >= 1400) score += 14;
  if (w >= 2000) score += 8;
  if (mime === "image/jpeg") score += 10;
  if (
    /\b(in\s*flight|takeoff|taking\s*off|landing|approach|final|taxiing|departing|arriving|airshow|spotting|airport|runway|airliner|jet|aircraft|airplane)\b/i.test(
      combinedText
    )
  ) {
    score += 18;
  }
  if (/\b(museum|static\s*display|parked\s*inside|hangar|black\s*and\s*white)\b/i.test(combinedText)) {
    score -= 12;
  }

  return {
    title,
    score,
    author,
    license: lic.license,
    licenseUrl: lic.licenseUrl,
    sourceUrl,
    downloadUrl: w > 1400 && info.thumburl ? info.thumburl : info.url,
    fallbackUrl: info.url,
  };
}

function selectDiverseCandidates(scored, targetCount) {
  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  const usedAuthors = new Map();
  const usedTitlePrefixes = new Set();

  const tryPick = (strictDiversity) => {
    for (const c of scored) {
      if (picked.length >= targetCount) break;
      if (picked.some((p) => p.title === c.title)) continue;

      const authorKey = c.author.toLowerCase();
      const authorCount = usedAuthors.get(authorKey) || 0;
      const prefixKey = c.title
        .replace(/^File:/i, "")
        .replace(/\.[a-z0-9]+$/i, "")
        .replace(/[\d_\-\(\)\s]+$/g, "")
        .slice(0, 26)
        .toLowerCase();

      if (strictDiversity) {
        if (authorCount >= 1) continue;
        if (prefixKey.length >= 10 && usedTitlePrefixes.has(prefixKey)) continue;
      } else {
        if (authorCount >= 2) continue;
      }

      picked.push(c);
      usedAuthors.set(authorKey, authorCount + 1);
      if (prefixKey.length >= 10) usedTitlePrefixes.add(prefixKey);
    }
  };

  tryPick(true);
  if (picked.length < targetCount) tryPick(false);
  if (picked.length < targetCount) {
    for (const c of scored) {
      if (picked.length >= targetCount) break;
      if (!picked.some((p) => p.title === c.title)) picked.push(c);
    }
  }
  return picked;
}

async function downloadImageBuffer(primaryUrl, fallbackUrl) {
  try {
    const res = await fetchWithRetry(primaryUrl, { isDownload: true });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 2048) return buf;
  } catch (err) {
    if (!fallbackUrl || fallbackUrl === primaryUrl) throw err;
  }
  const res2 = await fetchWithRetry(fallbackUrl, { isDownload: true });
  return Buffer.from(await res2.arrayBuffer());
}

async function processPhotoToWebp(inputBuf) {
  const pipeline = sharp(inputBuf, { failOn: "none" })
    .rotate()
    .resize({ width: 1200, withoutEnlargement: true })
    .webp({ quality: 80, effort: 5 });

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  if (data.length <= 2048) {
    throw new Error(`Processed WebP too small (${data.length} bytes)`);
  }
  return { buffer: data, width: info.width, height: info.height };
}

async function processIllustrationToWebp(inputBuf, spec) {
  const CANVAS_W = 1200;
  const CANVAS_H = 760;
  const MARGIN = 44;
  const PAPER = { r: 243, g: 242, b: 238 }; // #F3F2EE
  const INK = { r: 24, g: 31, b: 40 };      // #181F28

  const base = sharp(inputBuf, { failOn: "none", limitInputPixels: false }).flatten({
    background: "#ffffff",
  });
  const meta = await base.metadata();
  const origW = meta.width || 1200;
  const origH = meta.height || 800;

  let workingBuf = await base.png().toBuffer();

  if (spec.preset === "scavini-single") {
    const mx = Math.floor(origW * 0.56);
    const my = Math.floor(origH * 0.7);
    const mw = Math.max(1, origW - mx);
    const mh = Math.max(1, origH - my);
    const maskPng = await sharp({
      create: { width: mw, height: mh, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer();

    const bx = Math.max(4, Math.floor(origW * 0.012));
    const by = Math.max(4, Math.floor(origH * 0.012));

    workingBuf = await sharp(workingBuf)
      .composite([{ input: maskPng, left: mx, top: my }])
      .extract({
        left: bx,
        top: by,
        width: Math.max(10, origW - bx * 2),
        height: Math.max(10, origH - by * 2),
      })
      .png()
      .toBuffer();
  } else if (spec.preset === "custom") {
    if (Array.isArray(spec.masks) && spec.masks.length > 0) {
      const composites = [];
      for (const m of spec.masks) {
        const left = Math.max(0, Math.floor(origW * m.x));
        const top = Math.max(0, Math.floor(origH * m.y));
        const width = Math.max(1, Math.min(origW - left, Math.ceil(origW * m.w)));
        const height = Math.max(1, Math.min(origH - top, Math.ceil(origH * m.h)));
        const patch = await sharp({
          create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
        })
          .png()
          .toBuffer();
        composites.push({ input: patch, left, top });
      }
      workingBuf = await sharp(workingBuf).composite(composites).png().toBuffer();
    }
    if (spec.crop) {
      const left = Math.max(0, Math.floor(origW * spec.crop.x));
      const top = Math.max(0, Math.floor(origH * spec.crop.y));
      const width = Math.max(10, Math.min(origW - left, Math.floor(origW * spec.crop.w)));
      const height = Math.max(10, Math.min(origH - top, Math.floor(origH * spec.crop.h)));
      workingBuf = await sharp(workingBuf).extract({ left, top, width, height }).png().toBuffer();
    }
  }

  let trimmedBuf;
  try {
    trimmedBuf = await sharp(workingBuf)
      .trim({ background: "#ffffff", threshold: 20 })
      .png()
      .toBuffer();
  } catch {
    trimmedBuf = workingBuf;
  }

  const maxInnerW = CANVAS_W - MARGIN * 2;
  const maxInnerH = CANVAS_H - MARGIN * 2;

  const { data: rawGray, info: innerInfo } = await sharp(trimmedBuf)
    .resize({
      width: maxInnerW,
      height: maxInnerH,
      fit: "inside",
      kernel: sharp.kernel.lanczos3,
    })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pxCount = innerInfo.width * innerInfo.height;
  const toned = Buffer.allocUnsafe(pxCount * 3);
  for (let i = 0; i < pxCount; i++) {
    const lum = rawGray[i];
    let t;
    if (lum >= 240) t = 1;
    else if (lum <= 32) t = 0;
    else t = (lum - 32) / (240 - 32);

    const o = i * 3;
    toned[o] = Math.round(INK.r + (PAPER.r - INK.r) * t);
    toned[o + 1] = Math.round(INK.g + (PAPER.g - INK.g) * t);
    toned[o + 2] = Math.round(INK.b + (PAPER.b - INK.b) * t);
  }

  const tonedPng = await sharp(toned, {
    raw: { width: innerInfo.width, height: innerInfo.height, channels: 3 },
  })
    .png()
    .toBuffer();

  const leftOffset = Math.floor((CANVAS_W - innerInfo.width) / 2);
  const topOffset = Math.floor((CANVAS_H - innerInfo.height) / 2);

  const { data, info } = await sharp({
    create: {
      width: CANVAS_W,
      height: CANVAS_H,
      channels: 3,
      background: PAPER,
    },
  })
    .composite([{ input: tonedPng, left: leftOffset, top: topOffset }])
    .webp({ quality: 88, smartSubsample: false, effort: 5 })
    .toBuffer({ resolveWithObject: true });

  if (data.length <= 2048) {
    throw new Error(`Processed illustration WebP too small (${data.length} bytes)`);
  }
  return { buffer: data, width: info.width, height: info.height };
}

function cleanDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  for (const entry of fs.readdirSync(dirPath)) {
    const full = path.join(dirPath, entry);
    if (fs.statSync(full).isFile()) {
      fs.unlinkSync(full);
    }
  }
}

async function fetchPhotosForModel(aircraft, needed, { usedSourceUrls, rejectedUrls }) {
  const categoryTitles = new Set();
  const searchTitles = new Set();

  for (const cat of aircraft.photoCategories || []) {
    try {
      const files = await listCategoryFiles(cat, 90);
      for (const t of files) {
        if (PHOTO_EXT_RE.test(t) && !PHOTO_EXCLUDE_RE.test(t) && !MULTI_PLANE_TITLE_RE.test(t.replace(/_/g, " "))) {
          categoryTitles.add(t);
        }
      }
      if (categoryTitles.size >= 60) break;
    } catch (err) {
      console.warn(`  [CAT ERR] ${cat}: ${err.message}`);
    }
  }

  // If direct category files are sparse (common when Wikimedia organizes airliners by airline subcats),
  // descend 1 level into safe exterior subcategories (including "by airline" -> airline subcats).
  if (categoryTitles.size < needed * 8 && (aircraft.photoCategories || []).length > 0) {
    try {
      const rootCat = aircraft.photoCategories[0];
      let subcats = await listCategorySubcats(rootCat, 25);
      const byAirline = subcats.find((s) => /by\s+airline/i.test(s));
      if (byAirline) {
        const airlineSubcats = await listCategorySubcats(byAirline, 20);
        subcats = [...airlineSubcats, ...subcats.filter((s) => s !== byAirline)];
      }
      for (const sub of subcats.slice(0, 10)) {
        if (/by\s+airline/i.test(sub)) continue;
        try {
          const files = await listCategoryFiles(sub, 30);
          for (const t of files) {
            if (PHOTO_EXT_RE.test(t) && !PHOTO_EXCLUDE_RE.test(t) && !MULTI_PLANE_TITLE_RE.test(t.replace(/_/g, " "))) {
              categoryTitles.add(t);
            }
          }
          if (categoryTitles.size >= 60) break;
        } catch {
          // ignore individual subcat errors
        }
      }
    } catch (err) {
      console.warn(`  [SUBCAT ERR] ${aircraft.id}: ${err.message}`);
    }
  }

  if (categoryTitles.size < needed * 10 && aircraft.photoQuery) {
    try {
      const hits = await searchCommonsFiles(aircraft.photoQuery, 50);
      for (const t of hits) {
        if (
          !categoryTitles.has(t) &&
          PHOTO_EXT_RE.test(t) &&
          !PHOTO_EXCLUDE_RE.test(t) &&
          !MULTI_PLANE_TITLE_RE.test(t.replace(/_/g, " "))
        ) {
          searchTitles.add(t);
        }
      }
    } catch (err) {
      console.warn(`  [SEARCH ERR] ${aircraft.id}: ${err.message}`);
    }
  }

  const allTitles = [...categoryTitles, ...searchTitles].slice(0, 85);
  if (allTitles.length === 0) return [];

  const infos = await fetchImageInfoBatch(allTitles, 1280);
  const scored = [];
  for (const item of infos) {
    const cand = scorePhotoCandidate(item.title, item.info, aircraft, {
      fromCategory: categoryTitles.has(item.title),
      rejectedUrls,
    });
    if (cand && !usedSourceUrls.has(cand.sourceUrl)) {
      scored.push(cand);
    }
  }

  return selectDiverseCandidates(scored, needed + 5);
}

async function buildIllustrations(
  seed,
  rejectedUrls,
  { preserveExisting = false, existingIllustrations = [], startSeq = 0 } = {}
) {
  if (!preserveExisting) {
    cleanDir(ILLUS_DIR);
  }
  const existingByAircraft = new Set(existingIllustrations.map((m) => m.aircraftId));
  const illusEntries = seed.filter(
    (a) => a.illustration && a.illustration.title && (!preserveExisting || !existingByAircraft.has(a.id))
  );
  if (illusEntries.length === 0) {
    return [...existingIllustrations];
  }
  const uniqueIllusTitles = [...new Set(illusEntries.map((a) => a.illustration.title))];
  const illusInfos = await fetchImageInfoBatch(uniqueIllusTitles, 1800);
  const illusInfoByTitle = new Map(illusInfos.map((x) => [x.title, x.info]));
  const rawIllusCache = new Map();
  const assets = [...existingIllustrations];
  let illusSeq = preserveExisting ? startSeq : 0;

  for (const aircraft of illusEntries) {
    const spec = aircraft.illustration;
    const info = illusInfoByTitle.get(spec.title);
    if (!info) {
      console.warn(`  [ILLUS MISS] ${aircraft.id}: ${spec.title}`);
      continue;
    }

    const ext = info.extmetadata || {};
    const lic = validateAndNormalizeLicense(ext);
    const sourceUrl = (info.descriptionurl || "").trim();
    if (!lic || !sourceUrl.startsWith("https://") || rejectedUrls.has(sourceUrl)) {
      console.warn(`  [ILLUS SKIPPED] ${aircraft.id}: ${ext.LicenseShortName?.value}`);
      continue;
    }

    const author = sanitizePlainText(
      ext.Artist?.value || ext.Credit?.value || "",
      "Wikimedia Commons contributor"
    );

    try {
      let rawBuf = rawIllusCache.get(spec.title);
      if (!rawBuf) {
        rawBuf = await downloadImageBuffer(info.thumburl || info.url, info.url);
        rawIllusCache.set(spec.title, rawBuf);
      }

      const processed = await processIllustrationToWebp(rawBuf, spec);
      illusSeq++;
      const seqStr = String(illusSeq).padStart(3, "0");
      const hash = shortHash(`illus:${aircraft.id}:${spec.title}:${JSON.stringify(spec.crop || {})}`);
      const id = `i_${seqStr}_${hash}`;
      const filename = `${id}.webp`;
      fs.writeFileSync(path.join(ILLUS_DIR, filename), processed.buffer);

      assets.push({
        id,
        aircraftId: aircraft.id,
        kind: "illustration",
        src: `/media/illustrations/${filename}`,
        width: processed.width,
        height: processed.height,
        author,
        license: lic.license,
        licenseUrl: lic.licenseUrl,
        sourceUrl,
        adapted: true,
      });

      console.log(
        `  [ILLUS OK] ${filename} <- ${aircraft.id} (${lic.license}, ${(processed.buffer.length / 1024).toFixed(1)} KB)`
      );
    } catch (err) {
      console.warn(`  [ILLUS ERR] ${aircraft.id}: ${err.message}`);
    }
  }
  return assets;
}

async function main() {
  const expandMode = process.argv.includes("--expand");
  const refreshIllustrationsOnly = process.argv.includes("--refresh-illustrations");
  const seed = JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
  const rejectedUrls = loadRejectedUrls();

  console.log(
    `Loaded ${seed.length} aircraft models from catalog-seed.json (${rejectedUrls.size} rejected URLs blacklisted)`
  );

  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
  fs.mkdirSync(ILLUS_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(DATA_OUT_PATH), { recursive: true });

  // Load existing verified assets in --expand or --refresh-illustrations mode
  let keptPhotos = [];
  let keptIllustrations = [];
  const usedSourceUrls = new Set();
  let photoSeq = 0;
  let illusSeq = 0;

  if (expandMode || refreshIllustrationsOnly) {
    if (!fs.existsSync(DATA_OUT_PATH)) {
      throw new Error("--expand / --refresh-illustrations requires an existing src/data/aircraft.json");
    }
    const existing = JSON.parse(fs.readFileSync(DATA_OUT_PATH, "utf8"));
    for (const m of existing.media || []) {
      const fp = path.join(ROOT, "public", m.src.replace(/^\//, ""));
      if (rejectedUrls.has(m.sourceUrl)) {
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
        continue;
      }
      if (!fs.existsSync(fp)) continue;

      if (m.kind === "photo") {
        keptPhotos.push(m);
        usedSourceUrls.add(m.sourceUrl);
        const match = /^p_(\d+)_/.exec(m.id);
        if (match) photoSeq = Math.max(photoSeq, Number(match[1]));
      } else if (m.kind === "illustration" && expandMode && !refreshIllustrationsOnly) {
        keptIllustrations.push(m);
        const match = /^i_(\d+)_/.exec(m.id);
        if (match) illusSeq = Math.max(illusSeq, Number(match[1]));
      }
    }
    console.log(
      `Preserved ${keptPhotos.length} verified photos (highest seq: ${photoSeq}) and ${keptIllustrations.length} verified illustrations (highest seq: ${illusSeq}).`
    );
  } else {
    cleanDir(PHOTOS_DIR);
  }

  // Phase 1: Uniform technical illustrations
  console.log("\n=== PHASE 1: Processing uniform technical illustrations ===");
  const preserveIllus = expandMode && !refreshIllustrationsOnly;
  const illustrations = await buildIllustrations(seed, rejectedUrls, {
    preserveExisting: preserveIllus,
    existingIllustrations: keptIllustrations,
    startSeq: illusSeq,
  });
  console.log(
    `Phase 1 complete: ${illustrations.length} uniform illustrations (${illustrations.length - keptIllustrations.length} new).`
  );

  const newPhotos = [];
  if (!refreshIllustrationsOnly) {
    console.log("\n=== PHASE 2: Fetching real aircraft photos ===");
    for (let idx = 0; idx < seed.length; idx++) {
      const aircraft = seed[idx];
      const existingForModel = keptPhotos.filter((m) => m.aircraftId === aircraft.id).length;
      const target = aircraft.targetPhotos || 4;
      const needed = target - existingForModel;
      if (needed <= 0) {
        console.log(
          `[${String(idx + 1).padStart(2, "0")}/${seed.length}] ${aircraft.model}: already at ${existingForModel}/${target}`
        );
        continue;
      }

      let addedForModel = 0;
      try {
        const candidates = await fetchPhotosForModel(aircraft, needed, {
          usedSourceUrls,
          rejectedUrls,
        });
        for (const cand of candidates) {
          if (addedForModel >= needed) break;
          if (usedSourceUrls.has(cand.sourceUrl)) continue;
          try {
            const rawBuf = await downloadImageBuffer(cand.downloadUrl, cand.fallbackUrl);
            const processed = await processPhotoToWebp(rawBuf);
            photoSeq++;
            const seqStr = String(photoSeq).padStart(3, "0");
            const hash = shortHash(`photo:${aircraft.id}:${cand.title}`);
            const id = `p_${seqStr}_${hash}`;
            const filename = `${id}.webp`;
            fs.writeFileSync(path.join(PHOTOS_DIR, filename), processed.buffer);

            usedSourceUrls.add(cand.sourceUrl);
            newPhotos.push({
              id,
              aircraftId: aircraft.id,
              kind: "photo",
              src: `/media/photos/${filename}`,
              width: processed.width,
              height: processed.height,
              author: cand.author,
              license: cand.license,
              licenseUrl: cand.licenseUrl,
              sourceUrl: cand.sourceUrl,
            });
            addedForModel++;
          } catch (err) {
            console.warn(`  [DL ERR] ${aircraft.id} (${cand.title}): ${err.message}`);
          }
        }
      } catch (err) {
        console.warn(`  [FETCH ERR] ${aircraft.id}: ${err.message}`);
      }

      console.log(
        `[${String(idx + 1).padStart(2, "0")}/${seed.length}] ${aircraft.model}: +${addedForModel} photos (now ${existingForModel + addedForModel}/${target})`
      );
    }
  }

  const allMedia = [...illustrations, ...keptPhotos, ...newPhotos];
  const hasMedia = new Set(allMedia.map((m) => m.aircraftId));
  const includedAircraft = seed
    .filter((a) => hasMedia.has(a.id))
    .map((a) => ({
      id: a.id,
      icao: a.icao,
      manufacturer: a.manufacturer,
      family: a.family,
      model: a.model,
      category: a.category,
      size: a.size,
      facts: a.facts,
    }));

  const tmpDataPath = `${DATA_OUT_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(
    tmpDataPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), aircraft: includedAircraft, media: allMedia }, null, 2) + "\n",
    "utf8"
  );
  fs.renameSync(tmpDataPath, DATA_OUT_PATH);

  const photosCount = keptPhotos.length + newPhotos.length;
  let totalBytes = 0;
  for (const m of allMedia) {
    const filePath = path.join(ROOT, "public", m.src.replace(/^\//, ""));
    if (fs.existsSync(filePath)) totalBytes += fs.statSync(filePath).size;
  }

  console.log("\n=== BUILD SUMMARY ===");
  console.log(`Aircraft models: ${includedAircraft.length}`);
  console.log(`Photos:          ${photosCount} (+${newPhotos.length} new)`);
  console.log(`Illustrations:   ${illustrations.length} (+${illustrations.length - keptIllustrations.length} new)`);
  console.log(`Total media:     ${allMedia.length}`);
  console.log(`Total disk size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`Dataset written: ${DATA_OUT_PATH}`);

  const countsByModel = new Map();
  for (const m of allMedia) {
    countsByModel.set(m.aircraftId, (countsByModel.get(m.aircraftId) || 0) + 1);
  }
  const underFive = includedAircraft.filter((a) => (countsByModel.get(a.id) || 0) < 5);
  if (underFive.length > 0) {
    console.warn(`\nWARN: ${underFive.length} model(s) have < 5 total assets:`);
    for (const a of underFive) {
      console.warn(`  - ${a.id}: ${countsByModel.get(a.id) || 0}`);
    }
  } else {
    console.log("All models have >= 5 assets!");
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
