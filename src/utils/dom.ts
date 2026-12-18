/**
 * Safe DOM helpers and flat SVG icon builders.
 * Zero innerHTML with dynamic data — all nodes built via createElement / createElementNS + textContent.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

export type ChildNodeInput = Node | string | number | null | undefined | false;

export interface ElOptions {
  className?: string;
  id?: string;
  text?: string;
  title?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  dataset?: Record<string, string | undefined>;
  on?: Partial<{
    [K in keyof HTMLElementEventMap]: (ev: HTMLElementEventMap[K]) => void;
  }>;
}

/**
 * Validates that a URL is strictly https:// and returns its normalized href, or null.
 */
export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith("https://")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Validates relative/internal paths (/, ./, #) or https:// URLs. Rejects javascript:, data:, etc.
 */
export function safeHref(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("#")
  ) {
    // Reject protocol-relative //evil.com
    if (trimmed.startsWith("//")) return null;
    return trimmed;
  }
  return safeHttpsUrl(trimmed);
}

/**
 * Clears all child nodes of an element safely.
 */
export function clearEl(node: Element): void {
  node.replaceChildren();
}

/**
 * Creates a typed HTML element safely with attributes, dataset, listeners, and children.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options?: ElOptions,
  ...children: ChildNodeInput[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (options) {
    if (options.className) node.className = options.className;
    if (options.id) node.id = options.id;
    if (options.title) node.title = options.title;
    if (options.text !== undefined) node.textContent = options.text;

    if (options.attrs) {
      for (const [key, val] of Object.entries(options.attrs)) {
        if (val === null || val === undefined || val === false) continue;
        if (key === "href" && typeof val === "string") {
          const checked = safeHref(val);
          if (!checked) continue;
          node.setAttribute("href", checked);
          continue;
        }
        if (val === true) {
          node.setAttribute(key, "");
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }

    if (options.dataset) {
      for (const [key, val] of Object.entries(options.dataset)) {
        if (val !== undefined) node.dataset[key] = val;
      }
    }

    if (options.on) {
      for (const [eventName, handler] of Object.entries(options.on)) {
        if (handler) {
          node.addEventListener(eventName, handler as EventListener);
        }
      }
    }
  }

  appendChildren(node, children);
  return node;
}

export function appendChildren(parent: Node, children: ChildNodeInput[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      parent.appendChild(document.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
}

/**
 * Creates a safe external https:// link with rel="noopener noreferrer" target="_blank".
 * Falls back to a plain <span> if URL validation fails.
 */
export function externalLink(
  rawUrl: string | null | undefined,
  label: string,
  className?: string,
): HTMLElement {
  const valid = safeHttpsUrl(rawUrl);
  if (!valid) {
    return el("span", { className, text: label });
  }
  return el("a", {
    className,
    text: label,
    attrs: {
      href: valid,
      target: "_blank",
      rel: "noopener noreferrer",
    },
  });
}

function createSvg(
  viewBox: string,
  width: number,
  height: number,
  className?: string,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  return svg;
}

function svgPart<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const part = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    part.setAttribute(k, v);
  }
  return part;
}

export type IconName =
  | "logo"
  | "soundOn"
  | "soundOff"
  | "check"
  | "x"
  | "arrowRight"
  | "copy"
  | "external"
  | "search"
  | "camera"
  | "illustration"
  | "close"
  | "flame"
  | "clock";

/**
 * Crisp 100% flat avionics SVG icons created via createElementNS.
 */
export function svgIcon(
  name: IconName,
  size = 18,
  className?: string,
): SVGSVGElement {
  if (name === "logo") {
    const svg = createSvg("0 0 32 32", size, size, className);
    // Matte cockpit frame + amber avionics reticle ticks + minimalist aircraft silhouette
    svg.appendChild(
      svgPart("rect", {
        x: "1",
        y: "1",
        width: "30",
        height: "30",
        rx: "5",
        fill: "#0E1318",
        stroke: "#2B3542",
        "stroke-width": "1.5",
      }),
    );
    // Reticle corner ticks (amber)
    svg.appendChild(
      svgPart("path", {
        d: "M6 10V6H10M22 6H26V10M26 22V26H22M10 26H6V22",
        stroke: "#E5A024",
        "stroke-width": "1.5",
        "stroke-linecap": "square",
      }),
    );
    // Clean top-down swept aircraft silhouette
    svg.appendChild(
      svgPart("path", {
        d: "M16 6.5L17.4 13L24.5 17.5V19.3L17.4 17.3L17.1 22.3L20 24.1V25.5L16 24.4L12 25.5V24.1L14.9 22.3L14.6 17.3L7.5 19.3V17.5L14.6 13L16 6.5Z",
        fill: "#E6EAEF",
      }),
    );
    return svg;
  }

  const svg = createSvg("0 0 24 24", size, size, className);
  const strokeAttrs = {
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };

  switch (name) {
    case "soundOn":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M11 5L6 9H2V15H6L11 19V5Z",
        }),
      );
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5M18.8 5.5C21.7 8.5 21.7 15.5 18.8 18.5",
        }),
      );
      break;
    case "soundOff":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M11 5L6 9H2V15H6L11 19V5Z",
        }),
      );
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M22 9L16 15M16 9L22 15",
        }),
      );
      break;
    case "check":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M5 12.5L9.5 17L19 7.5",
        }),
      );
      break;
    case "x":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M6 6L18 18M18 6L6 18",
        }),
      );
      break;
    case "close":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M6 6L18 18M18 6L6 18",
        }),
      );
      break;
    case "arrowRight":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M5 12H19M13 6L19 12L13 18",
        }),
      );
      break;
    case "copy":
      svg.appendChild(
        svgPart("rect", {
          ...strokeAttrs,
          x: "9",
          y: "9",
          width: "11",
          height: "11",
          rx: "2",
        }),
      );
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M5 15H4C2.9 15 2 14.1 2 13V4C2 2.9 2.9 2 4 2H13C14.1 2 15 2.9 15 4V5",
        }),
      );
      break;
    case "external":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M14 4H20V10M10 14L20 4M18 13V18C18 19.1 17.1 20 16 20H6C4.9 20 4 19.1 4 18V8C4 6.9 4.9 6 6 6H11",
        }),
      );
      break;
    case "search":
      svg.appendChild(
        svgPart("circle", {
          ...strokeAttrs,
          cx: "11",
          cy: "11",
          r: "7",
        }),
      );
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M20 20L16.2 16.2",
        }),
      );
      break;
    case "camera":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M3 8C3 6.9 3.9 6 5 6H7.5L9 4H15L16.5 6H19C20.1 6 21 6.9 21 8V18C21 19.1 20.1 20 19 20H5C3.9 20 3 19.1 3 18V8Z",
        }),
      );
      svg.appendChild(
        svgPart("circle", {
          ...strokeAttrs,
          cx: "12",
          cy: "13",
          r: "3.5",
        }),
      );
      break;
    case "illustration":
      svg.appendChild(
        svgPart("rect", {
          ...strokeAttrs,
          x: "3",
          y: "4",
          width: "18",
          height: "16",
          rx: "2",
        }),
      );
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M3 9H21M9 9V20",
        }),
      );
      break;
    case "flame":
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M12 3C12 3 17 7.2 17 12.5C17 15.8 14.8 18.5 12 19.5C9.2 18.5 7 15.8 7 12.5C7 10.6 7.8 8.8 9 7.5C9 9 9.8 10 10.8 10.2C10.5 8 11.2 5.2 12 3Z",
        }),
      );
      break;
    case "clock":
      svg.appendChild(
        svgPart("circle", {
          ...strokeAttrs,
          cx: "12",
          cy: "12",
          r: "8.5",
        }),
      );
      svg.appendChild(
        svgPart("path", {
          ...strokeAttrs,
          d: "M12 7.5V12L15 14",
        }),
      );
      break;
  }

  return svg;
}
