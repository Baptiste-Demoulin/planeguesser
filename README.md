# Planeguesser

Browser-based aircraft identification game built with TypeScript, Vite, and Tailwind CSS v4.

## Features

- **Daily Challenge**: Globally synchronized 10-aircraft daily quiz (UTC) with shareable flight-log results and streak tracking.
- **Free Play**: Endless and Timed modes (`15s`–`90s`) with filters for media type (**All**, **Photos Only**, **Illustrations Only**), difficulty (**Manufacturer**, **Family**, **Exact Model**), and fleet categories.
- **Aircraft Hangar (`/hangar/`)**: Searchable, filterable reference directory of all 95 aircraft models with specs, recognition clues, and the complete `#credits` media attribution ledger.
- **Local-First & Privacy-Respecting**: Game stats, streaks, and sound preferences are stored solely in browser `localStorage` (`planeguesser_v1_*`). Self-hosted typography (`IBM Plex Sans` & `IBM Plex Mono`) and WebP media — no third-party font CDNs.

## Local Development

Requires Node.js 22+ (pinned in `.node-version`).

```bash
npm install
npm run dev
```

### Common Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite development server |
| `npm run build` | Production multi-page build to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run typecheck` | Strict TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit & dataset invariant tests |
| `npm run validate:data` | Audit `src/data/aircraft.json`, WebP assets, and open licenses |
| `npm run review:media` | Launch local media review app at `http://127.0.0.1:4321` |
| `npm run prune:media` | Remove media marked `incorrect` and blacklist their source URLs |
| `npm run fetch:media` | Fetch & process Wikimedia Commons aircraft media into WebP |
| `npm run db:migrate:local` | Apply Cloudflare D1 SQL migrations locally (`.wrangler/`) |
| `npm run dev:cf` | Build `dist/` and run Cloudflare Pages Functions + local D1 on port `8788` |

## Anonymous Global Stats (Cloudflare D1)

Planeguesser optionally tracks strictly anonymous aggregate counters (per-image attempt/correct totals and daily score buckets — zero IPs, cookies, user IDs, or personal data) via Cloudflare Pages Functions (`functions/api/*`) backed by a Cloudflare D1 database (`DB`).

### Local Testing

```bash
npm run db:migrate:local
npm run dev:cf
```

Then open `http://localhost:8788` to test the full app with live local D1 statistics. Local SQLite state lives under `.wrangler/` (git-ignored).

### Production D1 Setup (Cloudflare Pages)

1. Create the production D1 database:
   ```bash
   npx wrangler d1 create planeguesser-stats
   ```
2. Replace the placeholder `database_id` in `wrangler.jsonc` with the UUID returned by Wrangler.
3. Apply the SQL migrations to the remote database:
   ```bash
   npx wrangler d1 migrations apply planeguesser-stats --remote
   ```
4. In the Cloudflare Pages dashboard (**Settings → Functions → D1 database bindings**), bind variable name **`DB`** to `planeguesser-stats` for Production (and Preview if desired).

## Optional Display Ads

Ad slots remain completely hidden unless configured via environment variables (see `.env.example`):

- `VITE_ADSENSE_CLIENT`
- `VITE_ADSENSE_SLOT_SIDE` (desktop `>= 1280px` vertical `160×600` rail)
- `VITE_ADSENSE_SLOT_BOTTOM` (tablet/mobile `< 1280px` horizontal banner)

To preview placement locally without loading AdSense, append `?adpreview=1` to the URL.

## Deploying to Cloudflare Pages

Planeguesser is a pure static site with security and caching headers configured in `public/_headers`.

- **Framework preset**: `Vite` (or `None`)
- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Node.js version**: Automatically picked up from `.node-version` (`22`)

## Code & Media Licensing

- **Original code & design**: Source code, game engine, synthesized Web Audio cues, interface layout, and original SVG icon are original to this repository.
- **Aircraft media**: All aircraft photographs and technical illustrations under `public/media/` are sourced from **Wikimedia Commons** under commercial-compatible open licenses (`PD`, `CC0`, `CC BY`, `CC BY-SA`, or `FAL`). Full asset-by-asset author credits, license deeds, adaptation notes, and Wikimedia Commons links are maintained in `src/data/aircraft.json` and rendered at `/hangar/#credits`.
- **Trademarks**: Aircraft manufacturer names, model designations, and ICAO type codes belong to their respective owners and are used strictly for descriptive, educational identification.
