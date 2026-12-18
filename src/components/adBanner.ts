import { clearEl, el } from "../utils/dom";

/**
 * Responsive adaptive non-intrusive ad manager.
 *
 * - Wide desktop (>= 1280px / xl): single vertical skyscraper rail (160x600)
 *   docked alongside the centered main game column (sticky inside its rail, never crowding gameplay).
 * - Tablet / Mobile (< 1280px): single compact horizontal banner (320x50 mobile / 728x90 tablet)
 *   in normal document flow BELOW the game frame (separated by spacing & 1px border, zero CLS).
 * - Only ONE slot is active/populated per viewport breakpoint via matchMedia('(min-width: 1280px)')
 *   so ads are never double-loaded.
 * - Hidden completely when VITE_ADSENSE_CLIENT is unset, EXCEPT when ?adpreview=1 is in the URL.
 */

interface AdConfig {
  client: string;
  slotSide: string;
  slotBottom: string;
  preview: boolean;
}

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

let adsenseScriptInjected = false;

function readAdConfig(): AdConfig {
  const env = import.meta.env as Record<string, string | undefined>;
  const client = (env.VITE_ADSENSE_CLIENT ?? "").trim();
  const slotSide = (env.VITE_ADSENSE_SLOT_SIDE ?? "").trim();
  const slotBottom = (env.VITE_ADSENSE_SLOT_BOTTOM ?? "").trim();

  let preview = false;
  try {
    const params = new URLSearchParams(window.location.search);
    preview = params.get("adpreview") === "1";
  } catch {
    preview = false;
  }

  return { client, slotSide, slotBottom, preview };
}

function isValidAdsenseClient(client: string): boolean {
  return /^ca-pub-\d{8,20}$/.test(client);
}

function ensureAdsenseScript(client: string): void {
  if (adsenseScriptInjected) return;
  if (!isValidAdsenseClient(client)) return;
  const existing = document.querySelector<HTMLScriptElement>(
    'script[data-pg-adsense="1"]',
  );
  if (existing) {
    adsenseScriptInjected = true;
    return;
  }

  const script = document.createElement("script");
  script.async = true;
  script.crossOrigin = "anonymous";
  script.dataset.pgAdsense = "1";
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  document.head.appendChild(script);
  adsenseScriptInjected = true;
}

function buildPreviewBox(mode: "side" | "bottom"): HTMLElement {
  if (mode === "side") {
    return el(
      "div",
      {
        className:
          "ad-box-desktop ad-wireframe flex-col gap-1.5 select-none",
      },
      el("span", {
        className: "text-[10px] uppercase tracking-[0.12em] text-text-secondary",
        text: "ADVERTISEMENT",
      }),
      el("span", {
        className: "text-xs font-semibold text-accent-amber",
        text: "160×600 Skyscraper",
      }),
      el("span", {
        className: "text-[10px] text-text-muted",
        text: "Desktop Rail (>=1280px)",
      }),
    );
  }

  return el(
    "div",
    {
      className:
        "ad-box-horizontal ad-wireframe flex-col md:flex-row gap-1 md:gap-2 select-none",
    },
    el("span", {
      className: "text-[10px] uppercase tracking-[0.12em] text-text-secondary",
      text: "ADVERTISEMENT",
    }),
    el("span", {
      className: "text-[11px] font-semibold text-accent-amber",
      text: "728×90 / 320×50 Banner",
    }),
  );
}

function buildAdsenseBox(
  client: string,
  slot: string,
  mode: "side" | "bottom",
): HTMLElement {
  const wrapper = el("div", {
    className: mode === "side" ? "ad-box-desktop" : "ad-box-horizontal",
  });

  const ins = el("ins", {
    className:
      mode === "side"
        ? "adsbygoogle block w-[160px] h-[600px]"
        : "adsbygoogle block w-[320px] h-[50px] md:w-[728px] md:h-[90px] max-w-full",
    attrs: {
      "data-ad-client": client,
      "data-ad-slot": slot,
    },
  });

  wrapper.appendChild(ins);

  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch {
    // Ignore adblocker or uninitialized AdSense errors cleanly
  }

  return wrapper;
}

export interface AdaptiveAdMount {
  sideSlotEl: HTMLElement;
  bottomSlotEl: HTMLElement;
  destroy: () => void;
}

/**
 * Mounts the single-active-slot adaptive ad controller.
 * - `workspaceEl`: toggles `.has-desktop-rail` when ads/preview are active.
 * - `sideSlotEl`: `.ad-slot.ad-slot--desktop-rail` shown only on >= 1280px.
 * - `bottomSlotEl`: `.ad-slot.ad-slot--horizontal` shown only on < 1280px.
 */
export function mountAdaptiveAds(
  workspaceEl: HTMLElement,
  sideSlotEl: HTMLElement,
  bottomSlotEl: HTMLElement,
): AdaptiveAdMount {
  const config = readAdConfig();
  const hasRealAds =
    isValidAdsenseClient(config.client) &&
    (Boolean(config.slotSide) || Boolean(config.slotBottom));

  const shouldRender = hasRealAds || config.preview;

  if (!shouldRender) {
    workspaceEl.classList.remove("has-desktop-rail");
    sideSlotEl.hidden = true;
    bottomSlotEl.hidden = true;
    clearEl(sideSlotEl);
    clearEl(bottomSlotEl);
    return {
      sideSlotEl,
      bottomSlotEl,
      destroy: () => undefined,
    };
  }

  if (hasRealAds && !config.preview) {
    ensureAdsenseScript(config.client);
  }

  const canShowSide = config.preview || Boolean(config.slotSide);
  const canShowBottom = config.preview || Boolean(config.slotBottom);

  const mq = window.matchMedia("(min-width: 1280px)");
  let activeMode: "side" | "bottom" | null = null;

  const populateSlot = (target: HTMLElement, mode: "side" | "bottom"): void => {
    clearEl(target);

    const allowed = mode === "side" ? canShowSide : canShowBottom;
    if (!allowed) {
      target.hidden = true;
      return;
    }

    target.hidden = false;
    target.appendChild(
      el("span", {
        className: "ad-label",
        text: "ADVERTISEMENT",
      }),
    );

    const slotId = mode === "side" ? config.slotSide : config.slotBottom;
    const box = config.preview
      ? buildPreviewBox(mode)
      : buildAdsenseBox(config.client, slotId, mode);
    target.appendChild(box);
  };

  const sync = (): void => {
    const nextMode: "side" | "bottom" = mq.matches ? "side" : "bottom";
    if (nextMode === activeMode) return;
    activeMode = nextMode;

    if (nextMode === "side") {
      bottomSlotEl.hidden = true;
      clearEl(bottomSlotEl);
      if (canShowSide) {
        workspaceEl.classList.add("has-desktop-rail");
        populateSlot(sideSlotEl, "side");
      } else {
        workspaceEl.classList.remove("has-desktop-rail");
        sideSlotEl.hidden = true;
      }
    } else {
      workspaceEl.classList.remove("has-desktop-rail");
      sideSlotEl.hidden = true;
      clearEl(sideSlotEl);
      populateSlot(bottomSlotEl, "bottom");
    }
  };

  sync();

  const onChange = (): void => sync();
  mq.addEventListener("change", onChange);

  return {
    sideSlotEl,
    bottomSlotEl,
    destroy: () => {
      mq.removeEventListener("change", onChange);
    },
  };
}
