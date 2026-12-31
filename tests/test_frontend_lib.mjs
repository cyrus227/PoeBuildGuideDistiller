// Node stdlib tests for site/lib/*.js (zero-build ES modules).
// Run: node --test tests/test_frontend_lib.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildTradePayload, resolveGearTrade } from "../site/lib/trade.js";
import {
  mergeVariant,
  indexEntities,
  parseEntityTokens,
  resolveGearPrice,
  isDateStale,
  formatMetric,
  computeWeightedScore,
  evaluateDefenseGaps,
  computeBuildFreshness,
  searchBuildsAndEntities,
} from "../site/lib/build-model.js";
import {
  makeChecklistKey,
  getChecklistState,
  toggleChecklistItem,
  getFontTier,
  setFontTier,
  getRecentBuilds,
  recordRecentBuild,
  exportProgress,
  importProgress,
} from "../site/lib/storage.js";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

// --- trade.js ---------------------------------------------------------------

test("trade ?q= payload: league in path only, filters, and/weight groups", () => {
  const gear = {
    trade_url: null,
    trade_filters: "fallback text",
    trade_query: {
      league: "Fate of the Vaal",
      category: "weapon.onehandmace",
      rarity: "unique",
      stats: [{ stat_id: "explicit.stat_1", min: 3, max: null }],
      weighted_sum: { min: 50, terms: [{ stat_id: "explicit.stat_2", weight: 10 }] },
      max_price: { value: 5, currency: "divine" },
      generated_date: "2026-12-27",
    },
  };
  const resolved = resolveGearTrade(gear);
  assert.equal(resolved.mode, "query");
  assert.ok(resolved.url.startsWith(
    "https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal?q="));
  const payload = JSON.parse(decodeURIComponent(resolved.url.split("?q=")[1]));
  assert.deepEqual(payload, resolved.payload);
  assert.ok(!("league" in payload));
  assert.ok(!JSON.stringify(payload).includes("league"));
  assert.equal(payload.query.status.option, "online");
  assert.deepEqual(payload.sort, { price: "asc" });
  assert.deepEqual(payload.query.filters.type_filters.filters.category,
    { option: "weapon.onehandmace" });
  assert.deepEqual(payload.query.filters.type_filters.filters.rarity, { option: "unique" });
  assert.deepEqual(payload.query.filters.trade_filters.filters.price,
    { max: 5, option: "divine" });
  const and = payload.query.stats.find((group) => group.type === "and");
  assert.deepEqual(and.filters, [{ id: "explicit.stat_1", value: { min: 3 } }]);
  assert.ok(!("max" in and.filters[0].value));
  const weight = payload.query.stats.find((group) => group.type === "weight");
  assert.equal(weight.value.min, 50);
  assert.deepEqual(weight.filters, [{ id: "explicit.stat_2", value: { weight: 10 } }]);
  assert.equal(resolved.fallbackText, "fallback text");
});

test("trade payload omits empty filter groups and null bounds", () => {
  const payload = buildTradePayload({
    league: "Standard", category: null, rarity: null,
    stats: [{ stat_id: "explicit.stat_9", min: null, max: null }],
    weighted_sum: null, max_price: null,
  });
  assert.ok(!("filters" in payload.query));
  assert.deepEqual(payload.query.stats, [{ type: "and", filters: [{ id: "explicit.stat_9" }] }]);
  const empty = buildTradePayload({
    league: "Standard", category: null, rarity: "rare",
    stats: [], weighted_sum: { min: 1, terms: [] }, max_price: null,
  });
  assert.deepEqual(empty.query.stats, []);
  assert.deepEqual(empty.query.filters,
    { type_filters: { filters: { rarity: { option: "rare" } } } });
});

test("resolveGearTrade priority: url > query > text", () => {
  const query = {
    league: "Standard", category: null, rarity: null,
    stats: [], weighted_sum: null, max_price: null,
  };
  assert.deepEqual(
    resolveGearTrade({ trade_url: "https://example.com/x", trade_query: query, trade_filters: "t" }),
    { mode: "url", url: "https://example.com/x", payload: null, fallbackText: "t" });
  // Invalid URL falls through to the structured query.
  assert.equal(resolveGearTrade({ trade_url: "not a url", trade_query: query }).mode, "query");
  assert.deepEqual(
    resolveGearTrade({ trade_url: null, trade_query: null, trade_filters: "manual" }),
    { mode: "text", url: null, payload: null, fallbackText: "manual" });
  assert.deepEqual(resolveGearTrade({}),
    { mode: "text", url: null, payload: null, fallbackText: null });
});

// --- build-model.js: variants ------------------------------------------------

test("mergeVariant: _remove, in-place replace, append; base untouched", () => {
  const build = {
    slug: "demo",
    buttons: { mapping: 2, boss: 5 },
    checklist: [
      { id: "A", label: "A1", stage: "mid" },
      { id: "B", label: "B1", stage: "mid" },
    ],
    variants: {
      bossing: {
        buttons: { boss: 3 },
        checklist: [
          { id: "A", _remove: true },
          { id: "B", label: "B2", stage: "mid" },
          { id: "C", label: "C1", stage: "mid" },
        ],
      },
    },
  };
  const snapshot = JSON.stringify(build);
  const merged = mergeVariant(build, "bossing");
  assert.equal(merged.activeVariant, "bossing");
  assert.deepEqual(merged.checklist, [
    { id: "B", label: "B2", stage: "mid" },
    { id: "C", label: "C1", stage: "mid" },
  ]);
  assert.deepEqual(merged.buttons, { mapping: 2, boss: 3 });
  assert.equal(JSON.stringify(build), snapshot);
  merged.checklist[0].label = "mutated";
  assert.equal(build.checklist[1].label, "B1");
});

test("mergeVariant without variant returns a copy with activeVariant null", () => {
  const build = { slug: "demo", checklist: [{ id: "A", label: "A", stage: "mid" }] };
  const merged = mergeVariant(build, null);
  assert.equal(merged.activeVariant, null);
  assert.deepEqual(merged.checklist, build.checklist);
  assert.notEqual(merged, build);
  assert.equal(mergeVariant(build, "missing").activeVariant, "missing");
});

// --- build-model.js: entities -------------------------------------------------

const ENTITIES = [
  { id: "unique:trenchtimbre", name: "Trenchtimbre", name_zh: "壕溝之音", kind: "unique", poe2db_slug: "Trenchtimbre", icon: null, poe_ninja_name: null, pob_node_id: null },
  { id: "base:spiked-club", name: "Spiked Club", name_zh: null, kind: "base", poe2db_slug: "Spiked_Club", icon: null, poe_ninja_name: null, pob_node_id: null },
  { id: "skill_gem:zekoa", name: "Zekoa", name_zh: null, kind: "skill_gem", poe2db_slug: null, icon: null, poe_ninja_name: null, pob_node_id: null },
  { id: "unique:echo", name: "Echo", name_zh: null, kind: "unique", poe2db_slug: "Echo", icon: null, poe_ninja_name: null, pob_node_id: null },
  { id: "rune:echo", name: "Echo", name_zh: null, kind: "rune", poe2db_slug: null, icon: null, poe_ninja_name: null, pob_node_id: null },
];

test("parseEntityTokens: text, resolved, kind-qualified, id, ambiguous, unknown", () => {
  const index = indexEntities(ENTITIES);
  const segments = parseEntityTokens(
    "Use [[Trenchtimbre]] not [[base:spiked-club]]; [[Echo]] vs [[rune:Echo]]; [[Nope]] end",
    index);
  assert.deepEqual(segments[0], { type: "text", text: "Use " });
  assert.equal(segments[1].entity.id, "unique:trenchtimbre");
  assert.equal(segments[1].poe2dbUrl, "https://poe2db.tw/us/Trenchtimbre");
  assert.equal(segments[1].kind, null);
  assert.equal(segments[3].entity.id, "base:spiked-club");
  assert.equal(segments[3].kind, "base");
  const ambiguous = segments.find((s) => s.raw === "[[Echo]]");
  assert.equal(ambiguous.entity, null);
  assert.equal(ambiguous.poe2dbUrl, null);
  const qualified = segments.find((s) => s.raw === "[[rune:Echo]]");
  assert.equal(qualified.entity.id, "rune:echo");
  assert.equal(qualified.poe2dbUrl, null);
  const unknown = segments.find((s) => s.raw === "[[Nope]]");
  assert.equal(unknown.entity, null);
  assert.deepEqual(parseEntityTokens("", index), []);
  assert.deepEqual(parseEntityTokens(null, index), []);
});

// --- build-model.js: prices, metrics, freshness, gaps, search ----------------

test("resolveGearPrice: ninja overlay for priceable, build estimate otherwise", () => {
  const index = indexEntities(ENTITIES);
  const prices = {
    fetched_at: "2026-12-28",
    league: "Fate of the Vaal",
    items: { "unique:trenchtimbre": { value: 2.5, currency: "divine" } },
  };
  const now = "2026-12-29";
  assert.deepEqual(
    resolveGearPrice(
      { item: "[[Trenchtimbre]]", price: { value: 9, currency: "divine", date: "2026-12-01" } },
      index, prices, now),
    { value: 2.5, currency: "divine", source: "ninja", date: "2026-12-28", stale: false });
  // Rare/base items keep the build estimate and flag staleness past 14 days.
  assert.deepEqual(
    resolveGearPrice(
      { item: "Rare Mace", price: { value: 30, currency: "exalted", date: "2026-12-01" } },
      index, prices, now),
    { value: 30, currency: "exalted", source: "build", date: "2026-12-01", stale: true });
  assert.equal(
    resolveGearPrice(
      { item: "[[base:spiked-club]]", price: { value: 1, currency: "divine", date: "2026-12-20" } },
      index, prices, now).source,
    "build");
  // Priceable kind missing from prices.json falls back; no price at all -> nulls.
  assert.deepEqual(resolveGearPrice({ item: "[[Trenchtimbre]]", price: null }, index, null, now),
    { value: null, currency: null, source: "build", date: null, stale: false });
});

test("formatMetric and isDateStale boundaries", () => {
  assert.equal(formatMetric(null), "?");
  assert.equal(formatMetric(undefined), "?");
  assert.equal(formatMetric(0), "0");
  assert.equal(formatMetric(75, "%"), "75%");
  assert.equal(isDateStale("2026-12-15", "2026-12-29"), false);
  assert.equal(isDateStale("2026-12-14", "2026-12-29"), true);
  assert.equal(isDateStale(null, "2026-12-29"), false);
  assert.equal(isDateStale("2026-12-29", new Date("2026-12-29T12:00:00Z")), false);
});

test("computeWeightedScore: excludes null unknown dimensions instead of treating as 0", () => {
  const weights = { value: 25, survival: 30, feel: 30, growth: 15 };
  assert.deepEqual(
    computeWeightedScore({ value: 5, survival: 2, feel: 4, growth: 4 }, weights),
    { average: 3.7, known: 4, total: 4 },
  );
  assert.deepEqual(
    computeWeightedScore({ value: 4, survival: null, feel: 4, growth: null }, weights),
    { average: 4, known: 2, total: 4 },
  );
  assert.deepEqual(
    computeWeightedScore({ value: null, survival: null, feel: null, growth: null }, weights),
    { average: null, known: 0, total: 4 },
  );
});

test("evaluateDefenseGaps: ok, fail, unknown", () => {
  const gaps = evaluateDefenseGaps(
    { life: 1800, res: { fire: 75, cold: 60, lightning: null, chaos: 71 } },
    { res_min: 75, chaos_min: 60, life_min: 2000 });
  assert.deepEqual(gaps.map((g) => [g.key, g.status]), [
    ["fire", "ok"], ["cold", "fail"], ["lightning", "unknown"],
    ["chaos", "ok"], ["life", "fail"],
  ]);
  const lightning = gaps.find((g) => g.key === "lightning");
  assert.equal(lightning.actual, null);
  assert.equal(lightning.displayActual, "?");
  assert.equal(gaps[0].displayActual, "75");
});

test("computeBuildFreshness: archived, patch stale, price stale", () => {
  const meta = { current_league: "Fate of the Vaal", current_patch: "0.4.0" };
  const now = "2026-12-29";
  assert.deepEqual(
    computeBuildFreshness(
      { league: "Fate of the Vaal", patch: "0.4.0", price_snapshot_date: "2026-12-27" }, meta, now),
    { isArchived: false, isPatchStale: false, isPriceStale: false });
  assert.deepEqual(
    computeBuildFreshness(
      { league: "Fate of the Vaal", patch: "0.3.0", price_snapshot_date: "2026-12-01" }, meta, now),
    { isArchived: false, isPatchStale: true, isPriceStale: true });
  assert.deepEqual(
    computeBuildFreshness(
      { league: "Standard", patch: "0.3.0", price_snapshot_date: "2026-12-27" }, meta, now),
    { isArchived: true, isPatchStale: false, isPriceStale: false });
});

test("searchBuildsAndEntities: case-insensitive, zh name, buildSlugs", () => {
  const builds = [
    { slug: "spirit-walker-zekoa", title: "Spirit Walker Zekoa", class: "Huntress", ascendancy: "[[Spirit Walker]]" },
    { slug: "other", title: "Other", class: "Witch", ascendancy: "Infernalist" },
  ];
  const map = { "unique:trenchtimbre": ["spirit-walker-zekoa"] };
  const byTitle = searchBuildsAndEntities("ZEKOA", builds, ENTITIES, map);
  assert.deepEqual(byTitle.builds.map((b) => b.slug), ["spirit-walker-zekoa"]);
  const byZh = searchBuildsAndEntities("壕溝", builds, ENTITIES, map);
  assert.equal(byZh.entities.length, 1);
  assert.deepEqual(byZh.entities[0].buildSlugs, ["spirit-walker-zekoa"]);
  assert.deepEqual(searchBuildsAndEntities("  ", builds, ENTITIES, map),
    { builds: [], entities: [] });
  assert.deepEqual(searchBuildsAndEntities("echo", builds, ENTITIES, new Map()).entities
    .map((e) => e.buildSlugs), [[], []]);
});

// --- storage.js ---------------------------------------------------------------

test("checklist, font and recent helpers round-trip through storage", () => {
  const storage = memoryStorage();
  assert.equal(makeChecklistKey("demo", "mid-check-res"), "demo:mid-check-res");
  assert.deepEqual(getChecklistState(storage), {});
  toggleChecklistItem("demo", "mid-check-res", true, storage);
  toggleChecklistItem("demo", "mid-check-life", false, storage);
  assert.deepEqual(getChecklistState(storage),
    { "demo:mid-check-res": true, "demo:mid-check-life": false });

  assert.equal(getFontTier(storage), "fs-md");
  assert.equal(setFontTier("fs-lg", storage), "fs-lg");
  assert.equal(getFontTier(storage), "fs-lg");
  assert.equal(setFontTier("fs-huge", storage), "fs-lg");
  assert.equal(getFontTier(storage), "fs-lg");

  recordRecentBuild("a", storage, "2026-12-27T00:00:00Z");
  recordRecentBuild("b", storage, "2026-12-28T00:00:00Z");
  const recent = recordRecentBuild("a", storage, "2026-12-29T00:00:00Z");
  assert.deepEqual(recent.map((r) => r.slug), ["a", "b"]);
  assert.equal(recent[0].visitedAt, "2026-12-29T00:00:00Z");
  for (let i = 0; i < 25; i += 1) recordRecentBuild(`s${i}`, storage, "2026-12-29T00:00:00Z");
  assert.equal(getRecentBuilds(storage).length, 20);
});

test("storage helpers tolerate corrupt or missing storage", () => {
  const corrupt = memoryStorage({ "poebgd:checklist": "{oops", "poebgd:font": "fs-huge" });
  assert.deepEqual(getChecklistState(corrupt), {});
  assert.equal(getFontTier(corrupt), "fs-md");
  assert.deepEqual(getRecentBuilds(null), []);
  assert.equal(getFontTier(null), "fs-md");
});

test("export/import progress never carries pairing_token", () => {
  const storage = memoryStorage({ pairing_token: "secret" });
  toggleChecklistItem("demo", "mid-check-res", true, storage);
  setFontTier("fs-sm", storage);
  recordRecentBuild("demo", storage, "2026-12-29T00:00:00Z");
  const exported = exportProgress(storage, "2026-12-29T01:00:00Z");
  assert.equal(exported.version, 1);
  assert.equal(exported.exportedAt, "2026-12-29T01:00:00Z");
  assert.equal(exported.font, "fs-sm");
  const json = JSON.stringify(exported);
  assert.ok(!json.includes("pairing_token"));
  assert.ok(!json.includes("secret"));

  const target = memoryStorage();
  const result = importProgress(
    { version: 1, pairing_token: "evil", checklist: { "s:id": true, "s:bad": "yes" } },
    target);
  assert.deepEqual(result, { ok: true, importedChecklistCount: 1 });
  assert.deepEqual(getChecklistState(target), { "s:id": true });
  assert.ok(!JSON.stringify(target.dump()).includes("pairing_token"));
  assert.ok(!JSON.stringify(target.dump()).includes("evil"));

  // Full round-trip via JSON string.
  const restored = memoryStorage();
  assert.equal(importProgress(JSON.stringify(exported), restored).ok, true);
  assert.deepEqual(getChecklistState(restored), exported.checklist);
  assert.equal(getFontTier(restored), "fs-sm");
  assert.deepEqual(getRecentBuilds(restored), exported.recent);
});

test("importProgress rejects invalid input without writing", () => {
  const storage = memoryStorage();
  assert.equal(importProgress("{nope", storage).ok, false);
  assert.equal(importProgress({ version: 2, checklist: {} }, storage).ok, false);
  assert.equal(importProgress(null, storage).ok, false);
  assert.deepEqual(storage.dump(), {});
});
