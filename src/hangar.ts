import "./styles/main.css";
import rawDataset from "./data/aircraft.json";
import { fetchStatsSnapshot } from "./api/statsClient";
import { soundManager } from "./audio/soundManager";
import { createFooter, createHeader } from "./components/nav";
import {
  aggregateAircraftStats,
  classifyDifficulty,
  computeAccuracyPct,
} from "./engine/statsMath";
import type {
  Aircraft,
  AircraftCategory,
  AircraftDataset,
  MediaAsset,
  MediaKind,
} from "./types/game";
import type { DifficultyTier, MediaStat } from "./types/stats";
import { clearEl, el, externalLink, svgIcon } from "./utils/dom";

const dataset = rawDataset as unknown as AircraftDataset;

type PreviewFilter = "all" | MediaKind;
type CategoryFilter = "all" | AircraftCategory;
type HangarSort = "default" | "hardest" | "easiest" | "most_played";

const SORT_OPTIONS: ReadonlyArray<{ value: HangarSort; label: string }> = [
  { value: "default", label: "Default (A–Z)" },
  { value: "hardest", label: "Hardest First" },
  { value: "easiest", label: "Easiest First" },
  { value: "most_played", label: "Most Played" },
];

const CATEGORY_OPTIONS: ReadonlyArray<{ value: CategoryFilter; label: string }> = [
  { value: "all", label: "All Categories" },
  { value: "commercial", label: "Commercial" },
  { value: "cargo", label: "Cargo" },
  { value: "military", label: "Military" },
  { value: "business", label: "Business" },
  { value: "historic", label: "Historic" },
];

const PREVIEW_OPTIONS: ReadonlyArray<{ value: PreviewFilter; label: string }> = [
  { value: "all", label: "All Media" },
  { value: "photo", label: "Photos" },
  { value: "illustration", label: "Illustrations" },
];

interface HangarState {
  query: string;
  category: CategoryFilter;
  manufacturer: string;
  preview: PreviewFilter;
  sort: HangarSort;
  creditsFilter: PreviewFilter;
  highlightedId: string | null;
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

function buildMediaIndex(media: MediaAsset[]): Map<string, MediaAsset[]> {
  const map = new Map<string, MediaAsset[]>();
  for (const item of media) {
    const list = map.get(item.aircraftId);
    if (list) {
      list.push(item);
    } else {
      map.set(item.aircraftId, [item]);
    }
  }
  return map;
}

function formatCardSubtitle(aircraft: Aircraft): string {
  const mfr = aircraft.manufacturer.trim();
  const fam = aircraft.family.trim();
  if (!fam || fam.toLowerCase() === mfr.toLowerCase()) {
    return mfr;
  }
  const prefix = `${mfr.toLowerCase()} `;
  if (fam.toLowerCase().startsWith(prefix)) {
    const shortFam = fam.slice(mfr.length).trim();
    return shortFam ? `${mfr} · ${shortFam}` : mfr;
  }
  return `${mfr} · ${fam}`;
}

function capitalize(word: string): string {
  if (!word) return "";
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function pillClass(active: boolean): string {
  return active ? "filter-pill is-active" : "filter-pill";
}

function initHangar(): void {
  const root = document.getElementById("app");
  if (!root) return;

  const aircraftList = [...dataset.aircraft].sort((a, b) =>
    a.model.localeCompare(b.model),
  );
  const aircraftById = new Map<string, Aircraft>();
  for (const a of aircraftList) {
    aircraftById.set(a.id, a);
  }
  const mediaByAircraft = buildMediaIndex(dataset.media);

  const manufacturers = Array.from(
    new Set(aircraftList.map((a) => a.manufacturer)),
  ).sort((a, b) => a.localeCompare(b));

  const photoCount = dataset.media.filter((m) => m.kind === "photo").length;
  const illusCount = dataset.media.filter(
    (m) => m.kind === "illustration",
  ).length;

  const initialHash = decodeURIComponent(window.location.hash.replace(/^#/, ""));

  const state: HangarState = {
    query: "",
    category: "all",
    manufacturer: "all",
    preview: "all",
    sort: "default",
    creditsFilter: "all",
    highlightedId:
      initialHash && initialHash !== "credits" && aircraftById.has(initialHash)
        ? initialHash
        : null,
  };

  let statsAvailable = false;
  let mediaStats: Record<string, MediaStat> = {};

  const header = createHeader({
    active: "hangar",
    soundEnabled: soundManager.isEnabled(),
    onToggleSound: () => soundManager.toggle(),
  });
  const footer = createFooter();

  // Dynamic containers
  const categoryBar = el("div", { className: "flex flex-wrap gap-1.5" });
  const previewBar = el("div", { className: "flex flex-wrap gap-1.5" });
  const resultsCountEl = el("div", {
    className: "font-mono text-xs text-[#8E9BA8]",
  });
  const gridContainer = el("div", {
    className: "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4",
  });
  const creditsFilterBar = el("div", { className: "flex flex-wrap gap-1.5" });
  const creditsTableBody = el("tbody", {
    className: "divide-y divide-[#2B3542]",
  });
  const creditsCountEl = el("div", {
    className: "font-mono text-xs text-[#8E9BA8]",
  });

  // Search input
  const searchInput = el("input", {
    className:
      "w-full h-10 pl-9 pr-3 rounded border border-[#2B3542] bg-[#0E1318] text-sm text-[#E6EAEF] placeholder:text-[#586575] focus:outline-none focus:border-[#E5A024]",
    attrs: {
      type: "search",
      placeholder: "Search by model, manufacturer, ICAO (e.g. A359, B744, Concorde)...",
      "aria-label": "Search aircraft catalog",
    },
    on: {
      input: (ev) => {
        state.query = (ev.target as HTMLInputElement).value.trim().toLowerCase();
        renderGrid();
      },
    },
  });

  // Manufacturer select
  const mfrSelect = el(
    "select",
    {
      className:
        "h-10 px-3 rounded border border-[#2B3542] bg-[#0E1318] text-sm text-[#E6EAEF] focus:outline-none focus:border-[#E5A024] cursor-pointer",
      attrs: { "aria-label": "Filter by manufacturer" },
      on: {
        change: (ev) => {
          state.manufacturer = (ev.target as HTMLSelectElement).value;
          renderGrid();
        },
      },
    },
    el("option", { text: "All Manufacturers", attrs: { value: "all" } }),
    ...manufacturers.map((m) =>
      el("option", { text: m, attrs: { value: m } }),
    ),
  );

  // Sort select
  const sortSelect = el(
    "select",
    {
      className:
        "h-10 px-3 rounded border border-[#2B3542] bg-[#0E1318] text-sm text-[#E6EAEF] focus:outline-none focus:border-[#E5A024] cursor-pointer",
      attrs: { "aria-label": "Sort aircraft catalog" },
      on: {
        change: (ev) => {
          state.sort = (ev.target as HTMLSelectElement).value as HangarSort;
          renderGrid();
        },
      },
    },
    ...SORT_OPTIONS.map((opt) =>
      el("option", { text: opt.label, attrs: { value: opt.value } }),
    ),
  );

  function renderFilterBars(): void {
    clearEl(categoryBar);
    for (const opt of CATEGORY_OPTIONS) {
      categoryBar.appendChild(
        el("button", {
          className: pillClass(state.category === opt.value),
          text: opt.label,
          attrs: { type: "button" },
          on: {
            click: () => {
              state.category = opt.value;
              renderFilterBars();
              renderGrid();
            },
          },
        }),
      );
    }

    clearEl(previewBar);
    for (const opt of PREVIEW_OPTIONS) {
      previewBar.appendChild(
        el("button", {
          className: pillClass(state.preview === opt.value),
          text: opt.label,
          attrs: { type: "button" },
          on: {
            click: () => {
              state.preview = opt.value;
              renderFilterBars();
              renderGrid();
            },
          },
        }),
      );
    }
  }

  function buildAircraftCard(aircraft: Aircraft, assets: MediaAsset[]): HTMLElement {
    let activeIdx = 0;

    // Pick initial preview matching current preview filter
    if (state.preview !== "all") {
      const idx = assets.findIndex((m) => m.kind === state.preview);
      if (idx >= 0) activeIdx = idx;
    }

    const filteredAssets =
      state.preview === "all"
        ? assets
        : assets.filter((m) => m.kind === state.preview);
    const displayAssets = filteredAssets.length > 0 ? filteredAssets : assets;
    if (activeIdx >= displayAssets.length) activeIdx = 0;

    const isHighlighted = state.highlightedId === aircraft.id;

    const viewport = el("div", {
      className:
        "relative w-full aspect-[16/10] border-b border-[#2B3542] overflow-hidden flex items-center justify-center",
    });

    const imgEl = el("img", {
      className: "w-full h-full object-contain",
      attrs: {
        loading: "lazy",
        decoding: "async",
        alt: aircraft.model,
      },
    });

    const kindBadge = el("span", {
      className:
        "absolute top-2 left-2 px-1.5 py-0.5 rounded border font-mono text-[10px] uppercase tracking-[0.1em]",
    });

    const counterBadge = el("span", {
      className:
        "absolute top-2 right-2 px-1.5 py-0.5 rounded border border-[#2B3542] bg-[#0E1318]/90 text-[#8E9BA8] font-mono text-[10px]",
    });

    const attribEl = el("div", {
      className:
        "mt-2 pt-2 border-t border-[#2B3542] flex items-center justify-between gap-2 text-[11px] text-[#586575]",
    });

    const renderMediaFrame = (): void => {
      const current = displayAssets[activeIdx];
      if (!current) return;

      const isIllus = current.kind === "illustration";
      viewport.style.backgroundColor = isIllus ? "#F3F2EE" : "#0A0E12";
      imgEl.src = current.src;
      imgEl.className = isIllus
        ? "w-full h-full object-contain p-3"
        : "w-full h-full object-cover";

      kindBadge.textContent = isIllus ? "ILLUSTRATION" : "PHOTO";
      kindBadge.className = isIllus
        ? "absolute top-2 left-2 px-1.5 py-0.5 rounded border border-[#2B3542] bg-[#0E1318] text-[#E6EAEF] font-mono text-[10px] uppercase tracking-[0.1em]"
        : "absolute top-2 left-2 px-1.5 py-0.5 rounded border border-[#2B3542] bg-[#0E1318]/90 text-[#5BA3D0] font-mono text-[10px] uppercase tracking-[0.1em]";

      if (displayAssets.length > 1) {
        counterBadge.hidden = false;
        counterBadge.textContent = `${activeIdx + 1}/${displayAssets.length}`;
      } else {
        counterBadge.hidden = true;
      }

      clearEl(attribEl);
      attribEl.appendChild(
        el("span", {
          className: "truncate",
          text: `${isIllus ? "Drawing" : "Photo"}: ${current.author} · ${current.license}`,
          title: `${current.author} · ${current.license}`,
        }),
      );
      attribEl.appendChild(
        externalLink(
          current.sourceUrl,
          "Source",
          "shrink-0 text-[#5BA3D0] hover:underline font-mono",
        ),
      );
    };

    viewport.appendChild(imgEl);
    viewport.appendChild(kindBadge);
    viewport.appendChild(counterBadge);

    if (displayAssets.length > 1) {
      const prevBtn = el("button", {
        className:
          "absolute left-2 bottom-2 px-2 py-0.5 rounded border border-[#2B3542] bg-[#0E1318]/90 text-[#E6EAEF] hover:border-[#E5A024] font-mono text-xs cursor-pointer",
        text: "‹",
        attrs: {
          type: "button",
          "aria-label": `Previous image for ${aircraft.model}`,
        },
        on: {
          click: () => {
            activeIdx =
              (activeIdx - 1 + displayAssets.length) % displayAssets.length;
            renderMediaFrame();
          },
        },
      });
      const nextBtn = el("button", {
        className:
          "absolute right-2 bottom-2 px-2 py-0.5 rounded border border-[#2B3542] bg-[#0E1318]/90 text-[#E6EAEF] hover:border-[#E5A024] font-mono text-xs cursor-pointer",
        text: "›",
        attrs: {
          type: "button",
          "aria-label": `Next image for ${aircraft.model}`,
        },
        on: {
          click: () => {
            activeIdx = (activeIdx + 1) % displayAssets.length;
            renderMediaFrame();
          },
        },
      });
      viewport.appendChild(prevBtn);
      viewport.appendChild(nextBtn);
    }

    renderMediaFrame();

    const headerRow = el(
      "div",
      { className: "flex items-start justify-between gap-2" },
      el(
        "div",
        { className: "min-w-0" },
        el("h2", {
          className: "text-base font-semibold text-[#E6EAEF] leading-snug",
          text: aircraft.model,
        }),
        el("p", {
          className: "text-xs text-[#8E9BA8] mt-0.5",
          text: formatCardSubtitle(aircraft),
        }),
      ),
      el("span", {
        className:
          "shrink-0 px-2 py-0.5 rounded border border-[#E5A024]/50 bg-[#0E1318] font-mono text-xs font-semibold text-[#E5A024]",
        text: aircraft.icao,
        title: "ICAO Aircraft Type Designator",
      }),
    );

    const tagsRow = el(
      "div",
      { className: "flex flex-wrap items-center gap-1.5 mt-2.5" },
      el("span", {
        className:
          "px-2 py-0.5 rounded border border-[#2B3542] bg-[#1D2530] font-mono text-[10px] uppercase tracking-wider text-[#8E9BA8]",
        text: capitalize(aircraft.category),
      }),
      el("span", {
        className:
          "px-2 py-0.5 rounded border border-[#2B3542] bg-[#1D2530] font-mono text-[10px] uppercase tracking-wider text-[#8E9BA8]",
        text: capitalize(aircraft.size),
      }),
    );

    const specsGrid = el(
      "dl",
      {
        className:
          "grid grid-cols-3 gap-2 mt-3 p-2.5 rounded border border-[#2B3542] bg-[#0E1318]",
      },
      el(
        "div",
        undefined,
        el("dt", {
          className: "font-mono text-[10px] uppercase text-[#586575]",
          text: "First Flight",
        }),
        el("dd", {
          className: "font-mono text-xs text-[#E6EAEF] mt-0.5",
          text: String(aircraft.facts.firstFlight),
        }),
      ),
      el(
        "div",
        undefined,
        el("dt", {
          className: "font-mono text-[10px] uppercase text-[#586575]",
          text: "Wingspan",
        }),
        el("dd", {
          className: "font-mono text-xs text-[#E6EAEF] mt-0.5",
          text: `${aircraft.facts.wingspanM} m`,
        }),
      ),
      el(
        "div",
        undefined,
        el("dt", {
          className: "font-mono text-[10px] uppercase text-[#586575]",
          text: "Media",
        }),
        el("dd", {
          className: "font-mono text-xs text-[#E6EAEF] mt-0.5",
          text: `${assets.length} ${assets.length === 1 ? "asset" : "assets"}`,
        }),
      ),
    );

    const roleLine = el("p", {
      className: "text-xs font-medium text-[#5BA3D0] mt-3",
      text: aircraft.facts.role,
    });

    const clueLine = el("p", {
      className: "text-xs text-[#8E9BA8] mt-1 leading-relaxed flex-1",
      text: aircraft.facts.clue,
    });

    // Optional anonymous community recognition rate (only rendered when backend stats exist)
    let communityRow: HTMLElement | null = null;
    if (statsAvailable) {
      const agg = aggregateAircraftStats(aircraft.id, assets, mediaStats);
      const pct = computeAccuracyPct(agg.attempts, agg.correct);
      if (agg.attempts >= 1 && pct !== null) {
        const tier = classifyDifficulty(agg.attempts, agg.correct);
        communityRow = el(
          "div",
          { className: "community-stat mt-2.5" },
          el("span", {
            className: "community-stat-meta",
            text: `Community accuracy: ${pct}% (${agg.attempts.toLocaleString()})`,
          }),
          tier
            ? el("span", {
                className: `diff-pill diff-pill--${tier}`,
                text: diffPillLabel(tier),
              })
            : null,
        );
      }
    }

    const body = el(
      "div",
      { className: "p-4 flex flex-col flex-1" },
      headerRow,
      tagsRow,
      specsGrid,
      roleLine,
      clueLine,
      communityRow,
      attribEl,
    );

    return el(
      "article",
      {
        id: aircraft.id,
        className: [
          "scroll-mt-20 rounded border bg-[#161C24] overflow-hidden flex flex-col transition-colors",
          isHighlighted
            ? "border-[#E5A024] ring-1 ring-[#E5A024]"
            : "border-[#2B3542]",
        ].join(" "),
      },
      viewport,
      body,
    );
  }

  function renderGrid(): void {
    clearEl(gridContainer);

    const filtered = aircraftList.filter((a) => {
      if (state.category !== "all" && a.category !== state.category) {
        return false;
      }
      if (
        state.manufacturer !== "all" &&
        a.manufacturer !== state.manufacturer
      ) {
        return false;
      }
      const assets = mediaByAircraft.get(a.id) ?? [];
      if (state.preview !== "all") {
        const hasKind = assets.some((m) => m.kind === state.preview);
        if (!hasKind) return false;
      }
      if (state.query) {
        const hay =
          `${a.model} ${a.family} ${a.manufacturer} ${a.icao} ${a.facts.role} ${a.category} ${a.size}`.toLowerCase();
        if (!hay.includes(state.query)) return false;
      }
      return true;
    });

    const sorted = filtered.slice();
    if (state.sort !== "default") {
      const statsCache = new Map<string, MediaStat>();
      for (const a of sorted) {
        const assets = mediaByAircraft.get(a.id) ?? [];
        statsCache.set(a.id, aggregateAircraftStats(a.id, assets, mediaStats));
      }

      sorted.sort((a, b) => {
        const sa = statsCache.get(a.id) ?? { attempts: 0, correct: 0 };
        const sb = statsCache.get(b.id) ?? { attempts: 0, correct: 0 };
        const aRated = sa.attempts > 0;
        const bRated = sb.attempts > 0;

        // Always keep unrated aircraft cleanly at the bottom
        if (aRated !== bRated) return aRated ? -1 : 1;
        if (!aRated && !bRated) return a.model.localeCompare(b.model);

        if (state.sort === "most_played") {
          if (sb.attempts !== sa.attempts) return sb.attempts - sa.attempts;
          return a.model.localeCompare(b.model);
        }

        const accA = sa.correct / sa.attempts;
        const accB = sb.correct / sb.attempts;
        if (accA !== accB) {
          return state.sort === "hardest" ? accA - accB : accB - accA;
        }
        if (sb.attempts !== sa.attempts) return sb.attempts - sa.attempts;
        return a.model.localeCompare(b.model);
      });
    }

    resultsCountEl.textContent = `Showing ${sorted.length} of ${aircraftList.length} aircraft`;

    if (sorted.length === 0) {
      gridContainer.appendChild(
        el(
          "div",
          {
            className:
              "col-span-full p-8 rounded border border-[#2B3542] bg-[#161C24] text-center",
          },
          el("p", {
            className: "text-sm text-[#E6EAEF] font-medium",
            text: "No aircraft match your current filters.",
          }),
          el("button", {
            className:
              "mt-3 px-4 py-1.5 rounded border border-[#3E4C5E] bg-[#1D2530] text-xs text-[#E6EAEF] hover:border-[#E5A024] cursor-pointer",
            text: "Reset Filters",
            attrs: { type: "button" },
            on: {
              click: () => {
                state.query = "";
                state.category = "all";
                state.manufacturer = "all";
                state.preview = "all";
                state.sort = "default";
                searchInput.value = "";
                mfrSelect.value = "all";
                sortSelect.value = "default";
                renderFilterBars();
                renderGrid();
              },
            },
          }),
        ),
      );
      return;
    }

    for (const aircraft of sorted) {
      const assets = mediaByAircraft.get(aircraft.id) ?? [];
      if (assets.length === 0) continue;
      gridContainer.appendChild(buildAircraftCard(aircraft, assets));
    }
  }

  function renderCreditsFilterBar(): void {
    clearEl(creditsFilterBar);
    for (const opt of PREVIEW_OPTIONS) {
      creditsFilterBar.appendChild(
        el("button", {
          className: pillClass(state.creditsFilter === opt.value),
          text: opt.label,
          attrs: { type: "button" },
          on: {
            click: () => {
              state.creditsFilter = opt.value;
              renderCreditsFilterBar();
              renderCreditsTable();
            },
          },
        }),
      );
    }
  }

  function renderCreditsTable(): void {
    clearEl(creditsTableBody);

    const rows = dataset.media.filter((m) =>
      state.creditsFilter === "all" ? true : m.kind === state.creditsFilter,
    );

    creditsCountEl.textContent = `${rows.length} licensed media ${rows.length === 1 ? "asset" : "assets"}`;

    for (const media of rows) {
      const aircraft = aircraftById.get(media.aircraftId);
      const isIllus = media.kind === "illustration";

      const thumbBox = el(
        "div",
        {
          className: [
            "w-16 h-10 rounded border border-[#2B3542] overflow-hidden shrink-0 flex items-center justify-center",
            isIllus ? "bg-[#F3F2EE]" : "bg-[#0A0E12]",
          ].join(" "),
        },
        el("img", {
          className: isIllus
            ? "w-full h-full object-contain p-0.5"
            : "w-full h-full object-cover",
          attrs: {
            src: media.src,
            alt: aircraft ? aircraft.model : media.aircraftId,
            loading: "lazy",
            decoding: "async",
          },
        }),
      );

      const aircraftCell = el(
        "td",
        { className: "py-2.5 px-3 align-middle" },
        el(
          "div",
          { className: "flex items-center gap-3" },
          thumbBox,
          el(
            "div",
            { className: "min-w-0" },
            el("a", {
              className:
                "text-sm font-medium text-[#E6EAEF] hover:text-[#E5A024] transition-colors block truncate",
              text: aircraft ? aircraft.model : media.aircraftId,
              attrs: { href: `#${encodeURIComponent(media.aircraftId)}` },
            }),
            el("span", {
              className:
                "inline-block mt-0.5 font-mono text-[10px] uppercase tracking-wider text-[#8E9BA8]",
              text: isIllus ? "Illustration" : "Photo",
            }),
          ),
        ),
      );

      const authorCell = el("td", {
        className: "py-2.5 px-3 align-middle text-xs text-[#E6EAEF]",
        text: media.author,
      });

      const licenseParts: HTMLElement[] = [
        externalLink(
          media.licenseUrl,
          media.license,
          "inline-block px-2 py-0.5 rounded border border-[#2B3542] bg-[#0E1318] font-mono text-[11px] text-[#E6EAEF] hover:border-[#E5A024] hover:text-[#E5A024]",
        ),
      ];

      if (media.adapted) {
        licenseParts.push(
          el("span", {
            className:
              "inline-block ml-1.5 px-1.5 py-0.5 rounded border border-[#5BA3D0]/40 bg-[#0E1318] font-mono text-[10px] text-[#5BA3D0]",
            text: "Adapted",
            title: "Cropped, resized, and converted to WebP for uniform display",
          }),
        );
      }

      const licenseCell = el(
        "td",
        { className: "py-2.5 px-3 align-middle whitespace-nowrap" },
        ...licenseParts,
      );

      const sourceCell = el(
        "td",
        { className: "py-2.5 px-3 align-middle whitespace-nowrap text-right" },
        externalLink(
          media.sourceUrl,
          "Wikimedia Commons ↗",
          "font-mono text-xs text-[#5BA3D0] hover:text-[#E5A024] hover:underline",
        ),
      );

      creditsTableBody.appendChild(
        el(
          "tr",
          { className: "hover:bg-[#1D2530]/60 transition-colors" },
          aircraftCell,
          authorCell,
          licenseCell,
          sourceCell,
        ),
      );
    }
  }

  // Page header / stats summary
  const heroSection = el(
    "section",
    {
      className:
        "border-b border-[#2B3542] pb-6 mb-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4",
    },
    el(
      "div",
      undefined,
      el("div", {
        className:
          "font-mono text-xs uppercase tracking-[0.14em] text-[#E5A024] mb-1",
        text: "REFERENCE CATALOG",
      }),
      el("h1", {
        className: "text-2xl sm:text-3xl font-bold text-[#E6EAEF] tracking-tight",
        text: "Aircraft Hangar",
      }),
      el("p", {
        className: "text-sm text-[#8E9BA8] mt-1.5 max-w-2xl",
        text: "Inspect every aircraft in the Planeguesser database with ICAO codes, dimensions, recognition clues, and open-licensed media sources.",
      }),
    ),
    el(
      "div",
      { className: "grid grid-cols-3 gap-2 sm:gap-3 shrink-0" },
      el(
        "div",
        { className: "px-3 py-2 rounded border border-[#2B3542] bg-[#161C24]" },
        el("div", {
          className: "font-mono text-[10px] uppercase text-[#586575]",
          text: "Models",
        }),
        el("div", {
          className: "font-mono text-lg font-bold text-[#E6EAEF]",
          text: String(aircraftList.length),
        }),
      ),
      el(
        "div",
        { className: "px-3 py-2 rounded border border-[#2B3542] bg-[#161C24]" },
        el("div", {
          className: "font-mono text-[10px] uppercase text-[#586575]",
          text: "Photos",
        }),
        el("div", {
          className: "font-mono text-lg font-bold text-[#5BA3D0]",
          text: String(photoCount),
        }),
      ),
      el(
        "div",
        { className: "px-3 py-2 rounded border border-[#2B3542] bg-[#161C24]" },
        el("div", {
          className: "font-mono text-[10px] uppercase text-[#586575]",
          text: "Drawings",
        }),
        el("div", {
          className: "font-mono text-lg font-bold text-[#E5A024]",
          text: String(illusCount),
        }),
      ),
    ),
  );

  // Filter toolbar
  const searchWrapper = el(
    "div",
    { className: "relative flex-1 min-w-[220px]" },
    el(
      "span",
      {
        className:
          "absolute left-3 top-1/2 -translate-y-1/2 text-[#586575] pointer-events-none",
      },
      svgIcon("search", 15),
    ),
    searchInput,
  );

  const filterPanel = el(
    "section",
    {
      className: "p-4 rounded border border-[#2B3542] bg-[#161C24] mb-6 space-y-3",
      attrs: { "aria-label": "Hangar filters" },
    },
    el(
      "div",
      { className: "flex flex-col sm:flex-row gap-3" },
      searchWrapper,
      mfrSelect,
      sortSelect,
      el("a", {
        className:
          "h-10 px-3 rounded border border-[#2B3542] bg-[#1D2530] text-xs font-mono uppercase tracking-wider text-[#8E9BA8] hover:text-[#E6EAEF] hover:border-[#3E4C5E] inline-flex items-center justify-center shrink-0",
        text: "Jump to Credits ↓",
        attrs: { href: "#credits" },
      }),
    ),
    el(
      "div",
      {
        className:
          "flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-[#2B3542]",
      },
      categoryBar,
      previewBar,
    ),
    el(
      "div",
      { className: "flex items-center justify-between pt-1" },
      resultsCountEl,
    ),
  );

  // Credits section
  const creditsSection = el(
    "section",
    {
      id: "credits",
      className: "scroll-mt-20 mt-14 pt-8 border-t border-[#2B3542]",
    },
    el(
      "div",
      {
        className:
          "flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-4",
      },
      el(
        "div",
        undefined,
        el("div", {
          className:
            "font-mono text-xs uppercase tracking-[0.14em] text-[#E5A024] mb-1",
          text: "OPEN LICENSES",
        }),
        el("h2", {
          className: "text-xl sm:text-2xl font-bold text-[#E6EAEF]",
          text: "Media Attribution & Licenses",
        }),
        el("p", {
          className: "text-xs sm:text-sm text-[#8E9BA8] mt-1 max-w-2xl",
          text: "Every photograph and technical drawing on planeguesser.com is sourced from Wikimedia Commons under a commercial-friendly Creative Commons, Free Art, or Public Domain license. Items marked Adapted have been cropped, resized, or converted to WebP for uniform display.",
        }),
      ),
      el(
        "div",
        { className: "flex flex-col items-start sm:items-end gap-2" },
        creditsFilterBar,
        creditsCountEl,
      ),
    ),
    el(
      "div",
      {
        className:
          "rounded border border-[#2B3542] bg-[#161C24] overflow-x-auto",
      },
      el(
        "table",
        { className: "w-full text-left border-collapse min-w-[640px]" },
        el(
          "thead",
          { className: "bg-[#0E1318] border-b border-[#2B3542]" },
          el(
            "tr",
            undefined,
            el("th", {
              className:
                "py-2.5 px-3 font-mono text-[11px] uppercase tracking-wider text-[#8E9BA8] font-semibold",
              text: "Aircraft",
            }),
            el("th", {
              className:
                "py-2.5 px-3 font-mono text-[11px] uppercase tracking-wider text-[#8E9BA8] font-semibold",
              text: "Author",
            }),
            el("th", {
              className:
                "py-2.5 px-3 font-mono text-[11px] uppercase tracking-wider text-[#8E9BA8] font-semibold",
              text: "License",
            }),
            el("th", {
              className:
                "py-2.5 px-3 font-mono text-[11px] uppercase tracking-wider text-[#8E9BA8] font-semibold text-right",
              text: "Source",
            }),
          ),
        ),
        creditsTableBody,
      ),
    ),
  );

  const mainEl = el(
    "main",
    { className: "w-full max-w-[1280px] mx-auto px-4 sm:px-6 py-6 sm:py-8 flex-1" },
    heroSection,
    filterPanel,
    gridContainer,
    creditsSection,
  );

  const shell = el(
    "div",
    { className: "efb-shell" },
    header.element,
    mainEl,
    footer,
  );

  clearEl(root);
  root.appendChild(shell);

  renderFilterBars();
  renderGrid();
  renderCreditsFilterBar();
  renderCreditsTable();

  // Fetch anonymous community stats silently so Hangar degrades cleanly without backend
  void fetchStatsSnapshot().then((snap) => {
    if (!snap) return;
    statsAvailable = true;
    mediaStats = snap.media;
    renderGrid();
  });

  // Scroll to deep-linked aircraft or #credits
  if (initialHash) {
    requestAnimationFrame(() => {
      const target = document.getElementById(initialHash);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  }

  window.addEventListener("hashchange", () => {
    const nextHash = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    if (nextHash && nextHash !== "credits" && aircraftById.has(nextHash)) {
      state.highlightedId = nextHash;
      state.query = "";
      state.category = "all";
      state.manufacturer = "all";
      state.preview = "all";
      searchInput.value = "";
      mfrSelect.value = "all";
      renderFilterBars();
      renderGrid();
      requestAnimationFrame(() => {
        document
          .getElementById(nextHash)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  });
}

initHangar();
