#!/usr/bin/env node
/**
 * Planeguesser Local Media Review Web App
 *
 * Zero-dependency local HTTP server bound strictly to 127.0.0.1 for rapid
 * single-image curation of src/data/aircraft.json. Saves every decision
 * immediately to scripts/media-reviews.json and exposes an "Apply & Remove
 * Incorrect" action backed by scripts/prune-rejected.mjs.
 *
 * Usage:
 *   PATH="/usr/local/bin:$PATH" npm run review:media
 *   PORT=4321 node scripts/review-media.mjs
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pruneRejectedMedia } from "./prune-rejected.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const DATA_PATH = path.join(ROOT, "src", "data", "aircraft.json");
const REVIEWS_PATH = path.join(ROOT, "scripts", "media-reviews.json");
const MEDIA_DIR = path.join(ROOT, "public", "media");

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT) || 4321;

function loadDataset() {
  return JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
}

function loadReviews() {
  if (!fs.existsSync(REVIEWS_PATH)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(REVIEWS_PATH, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveReviewsAtomic(reviews) {
  const tmpPath = `${REVIEWS_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(reviews, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, REVIEWS_PATH);
}

function readRequestJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 256) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

const REVIEW_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Planeguesser · Media Review</title>
  <style>
    :root {
      --bg-canvas: #0E1318;
      --bg-panel: #161C24;
      --bg-surface: #1D2530;
      --border: #2B3542;
      --border-strong: #3E4C5E;
      --text: #E6EAEF;
      --text-sec: #8E9BA8;
      --text-muted: #586575;
      --amber: #E5A024;
      --amber-hover: #F0AE35;
      --blue: #5BA3D0;
      --ok: #3BAA6B;
      --ok-bg: #13261D;
      --err: #D95550;
      --err-bg: #291517;
      --paper: #F3F2EE;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg-canvas);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "IBM Plex Sans", "Segoe UI", sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }
    .mono {
      font-family: ui-monospace, "IBM Plex Mono", SFMono-Regular, Menlo, monospace;
      font-variant-numeric: tabular-nums;
    }
    header {
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border);
      padding: 12px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      letter-spacing: 0.08em;
      font-size: 14px;
    }
    .brand-tag {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      color: var(--amber);
      padding: 2px 7px;
      font-size: 11px;
      letter-spacing: 0.06em;
    }
    .stats-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .stat-pill {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      padding: 5px 10px;
      font-size: 12px;
      color: var(--text-sec);
    }
    .stat-pill strong { color: var(--text); margin-left: 4px; }
    .stat-pill.is-ok strong { color: var(--ok); }
    .stat-pill.is-err strong { color: var(--err); }
    .stat-pill.is-pending strong { color: var(--amber); }

    .btn {
      appearance: none;
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text);
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      border-radius: 3px;
    }
    .btn:hover:not(:disabled) { border-color: var(--amber); }
    .btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .btn-danger {
      background: var(--err-bg);
      border-color: var(--err);
      color: #F4A5A2;
    }
    .btn-danger:hover:not(:disabled) { background: var(--err); color: #0E1318; }
    .btn-ok {
      background: var(--ok-bg);
      border-color: var(--ok);
      color: #8FE3B1;
    }
    .btn-ok:hover:not(:disabled) { background: var(--ok); color: #0E1318; }
    .btn-amber {
      background: var(--amber);
      border-color: var(--amber);
      color: #0E1318;
    }
    .btn-amber:hover:not(:disabled) { background: var(--amber-hover); }

    .toolbar {
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border);
      padding: 10px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .pill-group {
      display: inline-flex;
      border: 1px solid var(--border);
      background: var(--bg-canvas);
      border-radius: 3px;
      overflow: hidden;
    }
    .pill {
      border: 0;
      border-right: 1px solid var(--border);
      background: transparent;
      color: var(--text-sec);
      padding: 6px 11px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .pill:last-child { border-right: 0; }
    .pill.is-active { background: var(--amber); color: #0E1318; }
    .search-input {
      background: var(--bg-canvas);
      border: 1px solid var(--border);
      color: var(--text);
      padding: 6px 10px;
      font-size: 13px;
      min-width: 240px;
      border-radius: 3px;
    }
    .search-input:focus { outline: 2px solid var(--amber); outline-offset: -1px; }

    .banner {
      margin: 12px 20px 0;
      padding: 10px 14px;
      border: 1px solid var(--border);
      background: var(--bg-panel);
      font-size: 13px;
      display: none;
    }
    .banner.is-visible { display: block; }
    .banner.is-ok { border-color: var(--ok); background: var(--ok-bg); color: #B9F2CF; }
    .banner.is-err { border-color: var(--err); background: var(--err-bg); color: #F7B5B2; }

    main {
      flex: 1;
      max-width: 1120px;
      width: 100%;
      margin: 0 auto;
      padding: 16px 20px 28px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .aircraft-header {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      padding: 14px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .aircraft-title-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
    }
    .aircraft-model {
      font-size: 22px;
      font-weight: 700;
      margin: 0;
      color: var(--text);
    }
    .badge {
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      border: 1px solid var(--border-strong);
      background: var(--bg-surface);
      color: var(--text);
      text-transform: uppercase;
    }
    .badge-amber { border-color: var(--amber); color: var(--amber); }
    .badge-blue { border-color: var(--blue); color: var(--blue); }
    .badge-ok { border-color: var(--ok); background: var(--ok-bg); color: #8FE3B1; }
    .badge-err { border-color: var(--err); background: var(--err-bg); color: #F4A5A2; }
    .aircraft-sub {
      margin-top: 4px;
      font-size: 13px;
      color: var(--text-sec);
    }
    .meta-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 4px;
      font-size: 12px;
      color: var(--text-sec);
    }
    .source-link {
      color: var(--blue);
      text-decoration: none;
    }
    .source-link:hover { text-decoration: underline; }

    .stage {
      background: #0A0E12;
      border: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 460px;
      max-height: 62vh;
      padding: 12px;
      position: relative;
      overflow: hidden;
    }
    .stage.is-illustration { background: var(--paper); }
    .stage img {
      max-width: 100%;
      max-height: 58vh;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .stage-meta {
      position: absolute;
      bottom: 8px;
      left: 10px;
      background: rgba(14, 19, 24, 0.86);
      border: 1px solid var(--border);
      color: var(--text-sec);
      padding: 3px 8px;
      font-size: 11px;
    }

    .actions {
      display: grid;
      grid-template-columns: 160px 1fr 1fr;
      gap: 12px;
    }
    .action-btn {
      padding: 14px 18px;
      font-size: 15px;
      justify-content: center;
    }
    .kbd {
      background: rgba(14, 19, 24, 0.45);
      border: 1px solid currentColor;
      padding: 1px 6px;
      font-size: 11px;
      border-radius: 2px;
      opacity: 0.85;
    }
    .empty-state {
      background: var(--bg-panel);
      border: 1px solid var(--border);
      padding: 48px 24px;
      text-align: center;
      color: var(--text-sec);
    }
    .empty-state h2 { color: var(--text); margin: 0 0 8px; font-size: 18px; }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(8, 11, 15, 0.82);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 50;
      padding: 16px;
    }
    .modal-backdrop.is-open { display: flex; }
    .modal-box {
      background: var(--bg-panel);
      border: 1px solid var(--border-strong);
      max-width: 460px;
      width: 100%;
      padding: 20px;
    }
    .modal-box h3 { margin: 0 0 10px; font-size: 16px; }
    .modal-box p { margin: 0 0 16px; font-size: 13px; color: var(--text-sec); line-height: 1.5; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 10px; }
    @media (max-width: 680px) {
      .actions { grid-template-columns: 1fr; }
      .meta-right { align-items: flex-start; }
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>PLANEGUESSER</span>
      <span class="brand-tag mono">MEDIA REVIEW</span>
    </div>
    <div class="stats-bar mono">
      <span class="stat-pill is-pending">PENDING<strong id="stat-pending">0</strong></span>
      <span class="stat-pill is-ok">CORRECT<strong id="stat-correct">0</strong></span>
      <span class="stat-pill is-err">INCORRECT<strong id="stat-incorrect">0</strong></span>
      <span class="stat-pill">TOTAL<strong id="stat-total">0</strong></span>
      <button type="button" id="btn-prune" class="btn btn-danger" disabled>Apply &amp; Remove Incorrect</button>
    </div>
  </header>

  <div class="toolbar">
    <div class="pill-group" id="status-filter" role="group" aria-label="Review status filter">
      <button type="button" class="pill is-active" data-status="pending">Pending</button>
      <button type="button" class="pill" data-status="all">All</button>
      <button type="button" class="pill" data-status="correct">Correct</button>
      <button type="button" class="pill" data-status="incorrect">Incorrect</button>
    </div>
    <div class="pill-group" id="kind-filter" role="group" aria-label="Media kind filter">
      <button type="button" class="pill is-active" data-kind="all">All Media</button>
      <button type="button" class="pill" data-kind="photo">Photos</button>
      <button type="button" class="pill" data-kind="illustration">Illustrations</button>
    </div>
    <input type="search" id="search-input" class="search-input" placeholder="Search aircraft, ICAO, manufacturer..." />
    <span class="mono" id="queue-info" style="margin-left:auto;font-size:12px;color:#8E9BA8;"></span>
  </div>

  <div id="status-banner" class="banner mono" role="status" aria-live="polite"></div>

  <main id="app-main"></main>

  <div id="prune-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="prune-modal-title">
    <div class="modal-box">
      <h3 id="prune-modal-title">Apply &amp; Remove Incorrect Media?</h3>
      <p id="prune-modal-desc"></p>
      <div class="modal-actions">
        <button type="button" id="btn-prune-cancel" class="btn">Cancel</button>
        <button type="button" id="btn-prune-confirm" class="btn btn-danger">Remove &amp; Validate</button>
      </div>
    </div>
  </div>

  <script>
    (function () {
      let aircraftById = new Map();
      let allMedia = [];
      let reviews = {};
      let statusFilter = "pending";
      let kindFilter = "all";
      let searchQuery = "";
      let currentIndex = 0;
      let historyStack = [];
      let busy = false;

      const statPending = document.getElementById("stat-pending");
      const statCorrect = document.getElementById("stat-correct");
      const statIncorrect = document.getElementById("stat-incorrect");
      const statTotal = document.getElementById("stat-total");
      const btnPrune = document.getElementById("btn-prune");
      const queueInfo = document.getElementById("queue-info");
      const statusBanner = document.getElementById("status-banner");
      const mainEl = document.getElementById("app-main");
      const searchInput = document.getElementById("search-input");
      const pruneModal = document.getElementById("prune-modal");
      const pruneModalDesc = document.getElementById("prune-modal-desc");
      const btnPruneCancel = document.getElementById("btn-prune-cancel");
      const btnPruneConfirm = document.getElementById("btn-prune-confirm");

      function el(tag, attrs, ...children) {
        const node = document.createElement(tag);
        if (attrs) {
          for (const [k, v] of Object.entries(attrs)) {
            if (v === undefined || v === null) continue;
            if (k === "class") node.className = v;
            else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
            else node.setAttribute(k, String(v));
          }
        }
        for (const ch of children) {
          if (ch === null || ch === undefined) continue;
          node.appendChild(typeof ch === "string" ? document.createTextNode(ch) : ch);
        }
        return node;
      }

      function clearEl(node) {
        while (node.firstChild) node.removeChild(node.firstChild);
      }

      function showBanner(msg, type) {
        statusBanner.textContent = msg;
        statusBanner.className = "banner mono is-visible " + (type === "err" ? "is-err" : "is-ok");
      }

      function getReviewStatus(mediaId) {
        return reviews[mediaId]?.status || "pending";
      }

      function getFilteredQueue() {
        const q = searchQuery.trim().toLowerCase();
        return allMedia.filter((m) => {
          const st = getReviewStatus(m.id);
          if (statusFilter !== "all" && st !== statusFilter) return false;
          if (kindFilter !== "all" && m.kind !== kindFilter) return false;
          if (q) {
            const a = aircraftById.get(m.aircraftId);
            const hay = [
              m.id,
              m.aircraftId,
              m.author,
              m.license,
              a?.model,
              a?.manufacturer,
              a?.family,
              a?.icao,
              a?.category,
            ]
              .filter(Boolean)
              .join(" ")
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      }

      function updateCounters() {
        let pending = 0;
        let correct = 0;
        let incorrect = 0;
        for (const m of allMedia) {
          const st = getReviewStatus(m.id);
          if (st === "correct") correct++;
          else if (st === "incorrect") incorrect++;
          else pending++;
        }
        statPending.textContent = String(pending);
        statCorrect.textContent = String(correct);
        statIncorrect.textContent = String(incorrect);
        statTotal.textContent = String(allMedia.length);
        btnPrune.disabled = incorrect === 0 || busy;
        btnPrune.textContent =
          incorrect > 0
            ? "Apply & Remove Incorrect (" + incorrect + ")"
            : "Apply & Remove Incorrect";
      }

      function preloadNext(queue, idx) {
        const nextItem = queue[idx + 1];
        if (nextItem) {
          const img = new Image();
          img.src = nextItem.src;
        }
      }

      function render() {
        updateCounters();
        const queue = getFilteredQueue();
        if (currentIndex >= queue.length) currentIndex = Math.max(0, queue.length - 1);
        clearEl(mainEl);

        if (queue.length === 0) {
          queueInfo.textContent = "0 / 0";
          mainEl.appendChild(
            el(
              "div",
              { class: "empty-state" },
              el("h2", null, statusFilter === "pending" ? "All caught up!" : "No matching media assets"),
              el(
                "p",
                null,
                statusFilter === "pending"
                  ? "Every item in this filter has been reviewed. Switch filters above or click Apply & Remove Incorrect to prune rejected images."
                  : "Adjust your status filter, media kind filter, or search query."
              )
            )
          );
          return;
        }

        const item = queue[currentIndex];
        const aircraft = aircraftById.get(item.aircraftId);
        const st = getReviewStatus(item.id);
        queueInfo.textContent = (currentIndex + 1) + " / " + queue.length + " in view";

        const statusBadge =
          st === "correct"
            ? el("span", { class: "badge badge-ok mono" }, "CORRECT")
            : st === "incorrect"
            ? el("span", { class: "badge badge-err mono" }, "INCORRECT")
            : el("span", { class: "badge badge-amber mono" }, "PENDING");

        const kindBadge = el(
          "span",
          { class: "badge badge-blue mono" },
          item.kind === "illustration" ? "ILLUSTRATION" : "PHOTO"
        );

        const titleRow = el(
          "div",
          { class: "aircraft-title-row" },
          el("h1", { class: "aircraft-model" }, aircraft ? aircraft.model : item.aircraftId),
          aircraft ? el("span", { class: "badge mono" }, aircraft.icao) : null,
          kindBadge,
          statusBadge
        );

        const subtitle = aircraft
          ? aircraft.manufacturer +
            " · " +
            aircraft.family +
            " · " +
            aircraft.category.toUpperCase() +
            " · " +
            aircraft.size.toUpperCase()
          : item.aircraftId;

        const metaRight = el(
          "div",
          { class: "meta-right mono" },
          el("span", null, "ID: " + item.id + " · " + item.width + "×" + item.height),
          el("span", null, item.author + " · " + item.license),
          typeof item.sourceUrl === "string" && item.sourceUrl.startsWith("https://")
            ? el(
                "a",
                {
                  class: "source-link",
                  href: item.sourceUrl,
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
                "Wikimedia Commons ↗"
              )
            : null
        );

        const headerBox = el(
          "section",
          { class: "aircraft-header" },
          el("div", null, titleRow, el("div", { class: "aircraft-sub" }, subtitle)),
          metaRight
        );

        const stage = el(
          "section",
          { class: "stage" + (item.kind === "illustration" ? " is-illustration" : "") },
          el("img", { src: item.src, alt: aircraft ? aircraft.model : item.aircraftId }),
          el("span", { class: "stage-meta mono" }, item.src)
        );

        const actions = el(
          "section",
          { class: "actions" },
          el(
            "button",
            {
              type: "button",
              class: "btn action-btn",
              disabled: historyStack.length === 0 && currentIndex === 0 ? "true" : null,
              onclick: () => goBack(),
            },
            "← Back ",
            el("span", { class: "kbd mono" }, "← / Z")
          ),
          el(
            "button",
            {
              type: "button",
              class: "btn btn-danger action-btn",
              onclick: () => submitReview(item, "incorrect"),
            },
            "✗ Incorrect ",
            el("span", { class: "kbd mono" }, "X / ⌫")
          ),
          el(
            "button",
            {
              type: "button",
              class: "btn btn-ok action-btn",
              onclick: () => submitReview(item, "correct"),
            },
            "✓ Correct ",
            el("span", { class: "kbd mono" }, "C / → / ↵")
          )
        );

        mainEl.appendChild(headerBox);
        mainEl.appendChild(stage);
        mainEl.appendChild(actions);
        preloadNext(queue, currentIndex);
      }

      async function submitReview(item, status) {
        if (busy) return;
        busy = true;
        try {
          const res = await fetch("/api/review", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mediaId: item.id, status }),
          });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Failed to save review");

          historyStack.push({ mediaId: item.id, prevIndex: currentIndex });
          if (historyStack.length > 100) historyStack.shift();
          reviews[item.id] = json.review;

          // If viewing "pending", the reviewed item disappears from queue so keep currentIndex.
          // Otherwise advance to next index.
          if (statusFilter !== "pending") {
            currentIndex++;
          }
        } catch (err) {
          showBanner("Save failed: " + err.message, "err");
        } finally {
          busy = false;
          render();
        }
      }

      function goBack() {
        const queue = getFilteredQueue();
        if (statusFilter === "pending" && historyStack.length > 0) {
          const prev = historyStack.pop();
          // Switch temporarily or find in allMedia? Re-open in "all" at that exact mediaId so user can fix a misclick!
          statusFilter = "all";
          document.querySelectorAll("#status-filter .pill").forEach((p) => {
            p.classList.toggle("is-active", p.dataset.status === "all");
          });
          const allQueue = getFilteredQueue();
          const idx = allQueue.findIndex((m) => m.id === prev.mediaId);
          currentIndex = idx >= 0 ? idx : 0;
          render();
          return;
        }
        if (currentIndex > 0) {
          currentIndex--;
          render();
        } else if (queue.length > 0 && historyStack.length > 0) {
          const prev = historyStack.pop();
          const idx = queue.findIndex((m) => m.id === prev.mediaId);
          if (idx >= 0) currentIndex = idx;
          render();
        }
      }

      async function loadState() {
        const res = await fetch("/api/state");
        const data = await res.json();
        aircraftById = new Map(data.aircraft.map((a) => [a.id, a]));
        allMedia = data.media;
        reviews = data.reviews || {};
        render();
      }

      // Filter handlers
      document.getElementById("status-filter").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-status]");
        if (!btn) return;
        statusFilter = btn.dataset.status;
        currentIndex = 0;
        document.querySelectorAll("#status-filter .pill").forEach((p) => {
          p.classList.toggle("is-active", p === btn);
        });
        render();
      });

      document.getElementById("kind-filter").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-kind]");
        if (!btn) return;
        kindFilter = btn.dataset.kind;
        currentIndex = 0;
        document.querySelectorAll("#kind-filter .pill").forEach((p) => {
          p.classList.toggle("is-active", p === btn);
        });
        render();
      });

      searchInput.addEventListener("input", () => {
        searchQuery = searchInput.value;
        currentIndex = 0;
        render();
      });

      // Prune modal handlers
      btnPrune.addEventListener("click", () => {
        const count = allMedia.filter((m) => getReviewStatus(m.id) === "incorrect").length;
        if (count === 0) return;
        pruneModalDesc.textContent =
          "This will permanently delete " +
          count +
          " WebP file(s), remove them from src/data/aircraft.json, blacklist their Wikimedia Commons URLs in scripts/rejected-urls.json so they are never re-downloaded, and run validate-data.mjs.";
        pruneModal.classList.add("is-open");
      });

      btnPruneCancel.addEventListener("click", () => {
        pruneModal.classList.remove("is-open");
      });

      btnPruneConfirm.addEventListener("click", async () => {
        pruneModal.classList.remove("is-open");
        if (busy) return;
        busy = true;
        updateCounters();
        try {
          const res = await fetch("/api/prune", { method: "POST" });
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || "Prune failed");
          const s = json.summary;
          showBanner(
            "Pruned " +
              s.removedMediaCount +
              " asset(s) (" +
              s.deletedFilesCount +
              " files deleted), blacklisted " +
              s.rejectedUrlsTotal +
              " total URL(s). Dataset now: " +
              s.remainingAircraftCount +
              " aircraft, " +
              s.remainingMediaCount +
              " media. Validation: " +
              (s.validationPassed ? "PASSED" : "FAILED"),
            s.validationPassed ? "ok" : "err"
          );
          historyStack = [];
          currentIndex = 0;
          await loadState();
        } catch (err) {
          showBanner("Prune error: " + err.message, "err");
        } finally {
          busy = false;
          render();
        }
      });

      // Keyboard shortcuts
      document.addEventListener("keydown", (e) => {
        if (pruneModal.classList.contains("is-open")) {
          if (e.key === "Escape") pruneModal.classList.remove("is-open");
          return;
        }
        if (document.activeElement === searchInput) {
          if (e.key === "Escape") searchInput.blur();
          return;
        }
        const queue = getFilteredQueue();
        const item = queue[currentIndex];
        const key = e.key;

        if (key === "ArrowLeft" || key === "z" || key === "Z") {
          e.preventDefault();
          goBack();
        } else if (item && (key === "c" || key === "C" || key === "ArrowRight" || key === "Enter")) {
          e.preventDefault();
          submitReview(item, "correct");
        } else if (item && (key === "x" || key === "X" || key === "Backspace")) {
          e.preventDefault();
          submitReview(item, "incorrect");
        }
      });

      loadState().catch((err) => {
        showBanner("Failed to load dataset: " + err.message, "err");
      });
    })();
  </script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const pathname = urlObj.pathname;

    if (req.method === "GET" && pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(REVIEW_HTML);
      return;
    }

    if (req.method === "GET" && pathname === "/api/state") {
      const dataset = loadDataset();
      const reviews = loadReviews();
      sendJson(res, 200, {
        aircraft: dataset.aircraft,
        media: dataset.media,
        reviews,
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/review") {
      const body = await readRequestJson(req);
      const { mediaId, status } = body || {};
      if (typeof mediaId !== "string" || (status !== "correct" && status !== "incorrect")) {
        sendJson(res, 400, { error: "Invalid mediaId or status" });
        return;
      }

      const dataset = loadDataset();
      const asset = dataset.media.find((m) => m.id === mediaId);
      if (!asset) {
        sendJson(res, 404, { error: "Media asset not found" });
        return;
      }

      const reviews = loadReviews();
      const entry = {
        status,
        sourceUrl: asset.sourceUrl,
        aircraftId: asset.aircraftId,
        reviewedAt: new Date().toISOString(),
      };
      reviews[mediaId] = entry;
      saveReviewsAtomic(reviews);
      sendJson(res, 200, { ok: true, review: entry });
      return;
    }

    if (req.method === "POST" && pathname === "/api/prune") {
      const summary = pruneRejectedMedia();
      sendJson(res, 200, { ok: true, summary });
      return;
    }

    if (req.method === "GET" && pathname.startsWith("/media/")) {
      const rel = pathname.slice("/media/".length);
      const resolved = path.resolve(MEDIA_DIR, rel);
      if (!resolved.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(resolved)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "image/webp",
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      });
      fs.createReadStream(resolved).pipe(res);
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    sendJson(res, 500, { error: err.message || "Internal error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Planeguesser Media Review App listening at http://${HOST}:${PORT}`);
  console.log(`Press Ctrl+C to stop.`);
});
