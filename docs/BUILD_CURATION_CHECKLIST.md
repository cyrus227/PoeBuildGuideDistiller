# Build Curation & Verification Checklist

Workflow: **Muse curates PR (`data/builds/*`, `data/entities.json`) -> CI runs `validate_builds.py` -> Verifier AI fact-checks PR -> Owner merges.**

---

## Part A: Curator Checklist (Muse)

### 1. Scope & Files
- Only edit `data/builds/<league-slug>-<build-slug>.json` and `data/entities.json` (and `data/meta.json` only on a new league/patch).
- Never commit `_dist/`, `data/builds/index.json`, `data/prices.json`, or binary icon files.
- Match `league` and `patch` to `data/meta.json`; set `verified_date` and `price_snapshot_date` to today (`YYYY-MM-DD`).

### 2. Evidence & Zero Fabrication
- `evidence.grade` MUST be `"proven"` or `"inferred"` — NEVER `"paper"`.
- Every URL in `evidence.links` must be a real, current-patch public guide / video / PoB source (no `poe.ninja` builds/profiles scraping).
- Populate `evidence.verified_against[]` with typed sources (`creator_claim`, `site_inference`, `pob_audit`, `played`), date, scope, and `derivative: true` for reposts/aggregators. `proven` requires at least one non-derivative `played` or `pob_audit` source.
- Missing or unverified numbers (`audit.dps.value`, `audit.ehp.value`, `audit.max_hit.*`, `gear[].price.value`, `skills[].spirit`, and unknown `decision.scores.*`) MUST be `null`, never `0` or guessed.
- Record author-claimed numbers (e.g. "~200K DPS", "<10 Divine") only as notes in `audit.config` / `decision.summary`, list unverified gaps in `audit.unverified`, and log unresolved source/mechanic conflicts in `contradictions[]`.
- Populate `poe2db_slug` and `detail` (`tags`, `summary`, `stats`) on every `skill_gem`, `support_gem`, `lineage_gem`, and `unique` in `data/entities.json`. Leave unverified `trade_query` and `icon` as `null`; put plain-text search criteria in `gear[].trade_filters`.

### 3. Entities & Passive Tree (`data/tree.json`)
- Register every `[[Entity]]` token in `data/entities.json` with accurate `kind` (`skill_gem` vs `support_gem` vs `lineage_gem`, etc.). Use `[[kind:Name]]` whenever two entities share a name.
- Look up every notable / keystone / ascendancy / anoint node ID directly in `data/tree.json`.
  - Populate `pob_node_id` (integer) on matching `data/entities.json` entries.
  - Populate `tree.nodes` with connected allocated node IDs and `tree.progression` with 15-level milestones (`Lv 15`, `30`, `45`, `60`, `75`, `90`); if travel nodes are shortest-path inferred rather than PoB-exported, note it in `audit.unverified`.
- Tag `changelog[]` entries with `type` (`patch|planner|price|rating|source`) and `rating_effect` (`kept|changed|unknown`).

### 4. Language & Structure
- User-facing text MUST be concise **Taiwan Traditional Chinese (`zh-TW`)** — avoid Cantonese/HK phrasing (`唔`, `攞`, `先買`) and Simplified Chinese. Keep English game entity names primary via `[[Entity]]`.
- Provide `budget` / `mid` / `endgame` progression in `gear` and `checklist`, plus `variants` (e.g. `mapping`, `bossing`) using stable IDs (`(budget|mid|endgame)-<type>-<name>`).

### 5. Local Commands Before Opening PR
- `python scripts/validate_builds.py` (must exit `0` with `0 errors`)
- `python scripts/build_dist.py` (must exit `0`; do not commit `_dist/`)
- Verify every ID in `tree.nodes` exists in `data/tree.json`.

---

## Part B: Fact-Check Checklist (Verifier AI)

CI already enforces JSON Schema, `[[Entity]]` cross-refs, no `paper` grade, and `_dist/` build. Focus strictly on **factual accuracy**:

1. **Source & Patch Reality**
   - Open/search `evidence.links`: do the guides actually exist, match the claimed `patch`/`league`, and reflect real gameplay (not theorycraft/clickbait or nerfed older-patch mechanics)?
   - Does `evidence.grade` match reality (`proven` = PoB/video-verified endgame clears + numbers; `inferred` = gameplay exists but numbers or pinnacle clears are unverified)?
2. **Budget & Endgame Claims**
   - Are required uniques/rares genuinely budget-friendly in the current league, or is there a hidden multi-Divine mandatory item?
   - Are major weaknesses (squishiness, mana issues, slow clear, clunkiness, pinnacle unverified) honestly surfaced in `audit.bottlenecks`, `audit.unverified`, and `decision.scores`?
3. **Mechanics & Gem Accuracy**
   - Do the main skill, supports, spirit reservations, ascendancy nodes, and anoint actually work together in the current patch?
   - Are `data/entities.json` `kind` classifications accurate (e.g. triggered skill gems labeled `skill_gem`, not `support_gem`)?
4. **Tree Node & Zero-Fabrication Audit**
   - Spot-check `tree.nodes` / `pob_node_id` against `data/tree.json` (especially duplicate notable names).
   - Confirm no fabricated DPS/EHP/max-hit/price/`stat_id` slipped in as non-null numbers.
5. **Copy Quality (`zh-TW`)**
   - Flag non-`zh-TW` phrasing (Cantonese/Simplified), broken tone, or unclear rotation/pitfall notes.

### Verifier Output Format
- **Verdict**: `APPROVE` | `REQUEST_CHANGES`
- **Blocking Issues** (fake/dead links, wrong patch mechanics, fabricated numbers, hidden expensive gear)
- **Minor Polish** (`zh-TW` wording, `kind` tweaks, clarity)
