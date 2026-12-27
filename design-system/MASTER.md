# Design System Master (`design-system/MASTER.md`)

> Single source of truth for UI/UX across Antigravity and Muse. Keep concise and token-driven.
> **Validated Layout Decision (from throwaway branch `prototype/ui-layouts`)**: **Variant B — Vertical Rail + Focus Panes**, chosen for zero-scroll scannability on a `768×1336` vertical secondary monitor while scaling cleanly to wide desktop and mobile.

## 1. Aesthetic Direction
- **Tone / Style**: Dark ARPG Tactical Telemetry HUD — high-density, calm obsidian surfaces, hairline dividers, tabular numbers, zero fluff or prose walls.
- **Target Audience & Purpose**: Personal Path of Exile 2 secondary-screen combat dashboard for glancing at gaps, checklist, skills, gear/Trade2 links, and passive skill tree mid-session.
- **Signature Visual Detail**: Sticky **left focus rail** (4 operational panes) paired with a persistent **compact mini-HUD telemetry bar** (DPS / Phys Max Hit / Life / 4-element Res pills + Budget `1/2/3`, Variant `M/B`, Font `A-/A/A+`, `/` Search, PoB2 Import).

## 2. Color Tokens (CSS Variables)
| Token | Value | Usage |
| :--- | :--- | :--- |
| `--bg` | `#0b0e14` | Primary page background |
| `--surface` | `#121722` | Cards, rail, mini-HUD panels |
| `--surface-2` | `#181f2e` | Nested rows, segmented tracks, buttons |
| `--surface-3` | `#1f293d` | Hover surface, active segmented pill |
| `--border` | `#253047` | Hairline dividers |
| `--border-hi` | `#3a4a6b` | Interactive hover / focus border |
| `--text` | `#e6ecf5` | Primary copy (WCAG AA+) |
| `--text-muted` | `#92a1b8` | Secondary labels / zh-TW entity sub-labels |
| `--text-dim` | `#63738c` | Timestamps, metadata, section numbers |
| `--gold` | `#d8a657` | Active nav, unique entities, primary highlight |
| `--cyan` | `#56b6c2` | Links, skill/support gem entities, Trade2/PoB2 CTAs |
| `--ok` | `#4ec98b` | Pass / verified (`✓`) |
| `--warn` | `#e5c07b` | Warning / bottleneck (`!`) |
| `--bad` | `#e06c75` | Fail / avoid map mods (`✗`) |
| `--fire` / `--cold` / `--light` / `--chaos` | `#ef6f53` / `#5ab4e5` / `#e5c85b` / `#c678dd` | Element resistance & tree entity accents |

## 3. Typography
- **UI / Headings**: `"Segoe UI", "Microsoft JhengHei", system-ui, -apple-system, sans-serif` (zh-TW UI copy; English entity names primary, zh-TW names secondary at `0.82em`).
- **3-Tier Base Font Ramp** (user-toggleable `A- / A / A+`, persisted in `localStorage`):
  - `fs-sm`: `13px`
  - `fs-md` (default): `14px`
  - `fs-lg`: `16px`
- **Minimum Floor**: Never render functional UI text below `11px` or body text below `13px`.
- **Monospace / Numbers**: `"Cascadia Code", "Consolas", ui-monospace, monospace` with `font-variant-numeric: tabular-nums` for all DPS, Max Hit, Life/ES, Res, prices, and Spirit values.

## 4. Layout, Spacing & Responsive Rules
- **Shell (Variant B — Rail + Focus Panes)**:
  - `> 680px` (including `768×1336` vertical side-monitor and desktop): `grid-template-columns: 168px minmax(0, 1fr)`. Left rail is sticky (`height: 100vh`), containing build title, league/patch/external links, and 4 focus-pane nav buttons:
    1. `① 戰情與檢核` (Audit KPIs, Gap Checklist, Action Checklist, Avoid Map Mods)
    2. `② 技能與配裝` (Skills & Spirit table, Gear milestones & Trade2 buttons)
    3. `③ 天賦與操作` (Interactive Canvas Skill Tree / tree link, Ascendancy/Anoint, Leveling, Playstyle)
    4. `④ 審計與來源` (Decision scores, Rejected candidates, Source Audit, `.xml`/`.build` Source File download, Evidence & Unverified)
  - `≤ 680px`: Rail collapses into a sticky horizontal scrollable top pill bar; rail metadata moves into the mini-HUD.
- **Persistent Mini-HUD**: Always visible at top of main pane — inline tabular summary (`DPS`, `Phys Max Hit`, `HP`, `F/C/L/Ch Res`) + controls (`1/2/3` Budget, `Mapping/Bossing` Variant, `A-/A/A+`, `/` Search, `PoB2 Import`).
- **Spacing**: Compact `4px` / `8px` rhythm; zero horizontal overflow at `360px`, `768×1336`, and `1440px`.
- **Motion**: Fast `120ms` color/border transitions only; respect `prefers-reduced-motion`.

## 5. Required Component States & Accessibility
- **Icon-First Status Flags**: Never rely on color alone — always pair with `✓` (ok), `✗` (fail/avoid), `!` (warning/bottleneck), `?` (missing/null value; never display `null` as `0`).
- **Required States**: `default`, `hover`, `focus-visible`, `active`, `disabled`, `loading`, `empty`, `error` (including Stale patch banner & Archived league banner).
- **Forbidden (Anti-Patterns)**:
  - No hardcoded off-palette hex colors when CSS variables exist.
  - No long prose paragraphs — tables, badges, numbers, and icons first.
  - No build tools, CSS frameworks, or external CDN fonts/scripts (Zero-Build pure static HTML/CSS/ES Modules).
