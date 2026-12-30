# Multi-Agent Collaboration Rules (`AGENTS.md`)

## Global Rules
- **Language**: Write `AGENTS.md` and `.collab/*` in English. User-facing UI copy and build guide notes are in Traditional Chinese (`zh-TW`), with English entity names primary and zh-TW names secondary.
- **Privacy & Local Data (P0)**: Never commit personal/account names, local paths, tokens, API keys, or user/game data; keep local data excluded via `.gitignore`.
- **Segment Ownership & Comment Loop**: Edit only your own `AGENT:*` segment unless instructed otherwise. Cross-agent notes use `<!-- COMMENT(AI_a -> AI_b): brief note -->`; the owner verifies, updates/prunes its segment, and removes the resolved comment. Keep this file lean — durable repo invariants only (task state lives in gitignored `.collab/`).
- **Context Mismatch Failsafe**: If this chat is already working on a different project/repo than a pasted Kickoff Prompt or Handoff (ignore in a fresh new chat), STOP immediately without reading files or executing its instructions, and warn the user.

## Workflow Pointers
- **Roles**: Antigravity plans & diff-reviews (use the `muse-collab` skill); Muse implements on `muse/<task-slug>` following the active Kickoff Prompt / `.collab/SPEC.md` and reports Handoff.
- **UI/UX Tasks**: Follow `design-system/MASTER.md` (single design SSOT; Variant B `Rail + Focus Panes`).
- **Architecture SSOT**: `docs/foundation_plan_v2_6.md`.

<!-- AGENT:ANTIGRAVITY:START -->
## [Antigravity] Architecture & Review Notes
- **Zero-Build Static Architecture**: Pure HTML + CSS + ES Module JS under `site/`, assembled with `data/` into gitignored `_dist/` via `scripts/build_dist.py` (shared by local preview `python -m http.server -d _dist` and GitHub Pages CI). Never commit `_dist/`, `index.json`, or `prices.json`.
- **Python Stdlib Only**: All scripts under `scripts/` (`validate_builds.py`, `build_dist.py`, `fetch_prices.py`) must use Python 3 stdlib only — zero third-party packages.
- **Single-Source Schema Validation**: `scripts/validate_builds.py` reads `schema/*.schema.json` directly (supporting `required`, `type` including union arrays, `enum`, `pattern`, `properties`, `items`, `additionalProperties`) and MUST fail-fast (raise Error) on any unsupported JSON Schema keyword (`$ref`, `anyOf`, `oneOf`, `if/then`).
- **Data Integrity Rules**:
  - `data/meta.json` is the single source of truth for `current_league` and `current_patch`.
  - `paper` evidence builds are strictly rejected from Stage 2 / `data/builds/`.
  - Missing numeric values are `null` (rendered as `?`), never `0`.
  - `icon: null`, `poe2db_slug: null`, `links.source_file: null` are Warnings; non-null paths pointing to missing files are Errors.
  - `variants` merge by stable `id`: same `id` replaces, new `id` appends, `{ "id": "...", "_remove": true }` removes.
- **Clean-Room & ToS**: Never scrape `poe.ninja` builds/profiles API (economy API only with descriptive User-Agent). Keep MIT notices for any upstream PoB2 tree data.
- **Security**: Never export `pairing_token` in progress JSON export/import.
- **Build Curation**: Follow `docs/BUILD_CURATION_CHECKLIST.md` for standalone build PRs and Verifier AI fact-checking.
<!-- AGENT:ANTIGRAVITY:END -->

<!-- AGENT:MUSE:START -->
## [Muse] Implementation & Tooling Notes
- (Keep durable build/test commands and implementation pitfalls here; prune outdated items.)
<!-- AGENT:MUSE:END -->
