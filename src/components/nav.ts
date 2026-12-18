import { clearEl, el, svgIcon } from "../utils/dom";

export type NavActivePage = "play" | "hangar" | "legal";

export interface HeaderOptions {
  active: NavActivePage;
  soundEnabled?: boolean;
  onToggleSound?: () => boolean;
  onLogoClick?: () => void;
}

export interface HeaderHandle {
  element: HTMLElement;
  setSoundState: (enabled: boolean) => void;
}

/**
 * Renders the shared flat EFB top navigation bar matching static legal/privacy pages.
 */
export function createHeader(options: HeaderOptions): HeaderHandle {
  const brandLink = el(
    "a",
    {
      className:
        "flex items-center gap-2.5 text-text-primary no-underline hover:text-accent-amber transition-colors rounded",
      attrs: { href: "/" },
      on: options.onLogoClick
        ? {
            click: (ev) => {
              if (options.active === "play") {
                ev.preventDefault();
                options.onLogoClick?.();
              }
            },
          }
        : undefined,
    },
    svgIcon("logo", 28, "block shrink-0"),
    el("span", {
      className:
        "font-mono text-sm font-bold tracking-[0.12em] uppercase text-text-primary",
      text: "PLANEGUESSER",
    }),
  );

  const playLink = el("a", {
    className:
      options.active === "play" ? "efb-nav-link is-active" : "efb-nav-link",
    text: "Play",
    attrs: {
      href: "/",
      "aria-current": options.active === "play" ? "page" : undefined,
    },
    on: options.onLogoClick
      ? {
          click: (ev) => {
            if (options.active === "play") {
              ev.preventDefault();
              options.onLogoClick?.();
            }
          },
        }
      : undefined,
  });

  const hangarLink = el("a", {
    className:
      options.active === "hangar" ? "efb-nav-link is-active" : "efb-nav-link",
    text: "Hangar",
    attrs: {
      href: "/hangar/",
      "aria-current": options.active === "hangar" ? "page" : undefined,
    },
  });

  let soundBtn: HTMLButtonElement | null = null;

  const setSoundState = (enabled: boolean): void => {
    if (!soundBtn) return;
    clearEl(soundBtn);
    soundBtn.appendChild(svgIcon(enabled ? "soundOn" : "soundOff", 17));
    soundBtn.setAttribute("aria-pressed", String(enabled));
    soundBtn.setAttribute(
      "aria-label",
      enabled ? "Mute cockpit sound effects" : "Enable cockpit sound effects",
    );
    soundBtn.title = enabled ? "Sound: ON" : "Sound: OFF";
  };

  if (options.onToggleSound) {
    soundBtn = el("button", {
      className: "btn-icon ml-1",
      attrs: { type: "button" },
      on: {
        click: () => {
          const next = options.onToggleSound?.() ?? false;
          setSoundState(next);
        },
      },
    });
    setSoundState(Boolean(options.soundEnabled));
  }

  const navGroup = el(
    "nav",
    {
      className: "flex items-center gap-1",
      attrs: { "aria-label": "Primary" },
    },
    playLink,
    hangarLink,
    soundBtn,
  );

  const inner = el("div", { className: "efb-header-inner" }, brandLink, navGroup);

  const header = el("header", { className: "efb-header" }, inner);

  return { element: header, setSoundState };
}

/**
 * Renders the shared flat footer with Hangar & Credits, Privacy & Legal, and copyright.
 */
export function createFooter(): HTMLElement {
  const linkClass =
    "text-text-secondary hover:text-text-primary no-underline transition-colors";

  const links = el(
    "div",
    { className: "flex flex-wrap items-center gap-4" },
    el("a", {
      className: linkClass,
      text: "Hangar & Credits",
      attrs: { href: "/hangar/#credits" },
    }),
    el("a", {
      className: linkClass,
      text: "Privacy & Legal",
      attrs: { href: "/legal/" },
    }),
  );

  const copy = el("span", {
    className: "font-mono text-xs text-text-muted",
    text: `© ${new Date().getUTCFullYear()} planeguesser.com · Open-licensed Wikimedia Commons media`,
  });

  const inner = el("div", { className: "efb-footer-inner" }, links, copy);

  return el("footer", { className: "efb-footer" }, inner);
}
