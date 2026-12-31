// Build/variant/entity/price/defense-gap model. Zero-build ES module:
// browser + Node, no imports. Shapes follow schema/build.schema.json,
// schema/entities.schema.json and docs/foundation_plan_v2_6.md (§6-§8).
// Missing numeric metrics are null and always display as "?", never "0".

const MERGE_ARRAYS = ["skills", "gear", "leveling", "checklist"];
const PRICEABLE_KINDS = new Set(["unique", "currency", "soul_core", "rune", "lineage_gem"]);

function clone(value) {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function mergeArrayById(baseItems, variantItems) {
  const merged = Array.isArray(baseItems) ? clone(baseItems) : [];
  for (const item of variantItems) {
    if (!item || typeof item.id !== "string") continue;
    const index = merged.findIndex((entry) => entry && entry.id === item.id);
    if (item._remove === true) {
      if (index !== -1) merged.splice(index, 1);
      continue;
    }
    const replacement = clone(item);
    delete replacement._remove;
    if (index === -1) merged.push(replacement);
    else merged[index] = replacement;
  }
  return merged;
}

export function mergeVariant(build, variantName) {
  const resolved = clone(build) ?? {};
  resolved.activeVariant = variantName ?? null;
  const variant = variantName != null ? build?.variants?.[variantName] : null;
  if (!variant || typeof variant !== "object") return resolved;
  if (variant.buttons && typeof variant.buttons === "object") {
    resolved.buttons = { ...(resolved.buttons ?? {}), ...clone(variant.buttons) };
  }
  for (const key of MERGE_ARRAYS) {
    if (Array.isArray(variant[key])) resolved[key] = mergeArrayById(build?.[key], variant[key]);
  }
  return resolved;
}

export function indexEntities(entities) {
  const list = Array.isArray(entities) ? entities : [];
  const byId = new Map();
  const byName = new Map();
  const byKindName = new Map();
  const ambiguousNames = new Set();
  for (const entity of list) {
    if (!entity || typeof entity !== "object") continue;
    if (typeof entity.id === "string") byId.set(entity.id, entity);
    if (typeof entity.name === "string") {
      if (byName.has(entity.name) && byName.get(entity.name) !== entity) {
        ambiguousNames.add(entity.name);
      } else {
        byName.set(entity.name, entity);
      }
      if (typeof entity.kind === "string") byKindName.set(`${entity.kind}:${entity.name}`, entity);
    }
  }
  return { entities: list, byId, byName, byKindName, ambiguousNames };
}

function asIndex(entityIndex) {
  if (Array.isArray(entityIndex)) return indexEntities(entityIndex);
  return entityIndex ?? indexEntities([]);
}

export function parseEntityTokens(text, entityIndex) {
  const index = asIndex(entityIndex);
  const source = typeof text === "string" ? text : "";
  const segments = [];
  const pattern = /\[\[([^\]]+)\]\]/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", text: source.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    const inner = match[1].trim();
    const colon = inner.indexOf(":");
    let kind = null;
    let name = inner;
    if (colon > 0 && /^[a-z_]+$/.test(inner.slice(0, colon))) {
      kind = inner.slice(0, colon);
      name = inner.slice(colon + 1);
    }
    let entity = null;
    if (kind != null) {
      // [[kind:Name]] by display name, or [[kind:slug]] by entity id.
      entity = index.byKindName?.get(`${kind}:${name}`) ?? index.byId?.get(inner) ?? null;
    } else if (!index.ambiguousNames?.has(name)) {
      entity = index.byName?.get(name) ?? null;
    }
    segments.push({
      type: "entity",
      raw,
      name,
      kind,
      entity,
      poe2dbUrl: entity?.poe2db_slug ? `https://poe2db.tw/us/${entity.poe2db_slug}` : null,
    });
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < source.length) segments.push({ type: "text", text: source.slice(lastIndex) });
  return segments;
}

export function formatMetric(val, suffix = "") {
  if (val == null || (typeof val === "number" && Number.isNaN(val))) return "?";
  return `${val}${suffix}`;
}

export function computeWeightedScore(scores, weights) {
  const keys = ["value", "survival", "feel", "growth"];
  const defaultWeights = { value: 25, survival: 30, feel: 30, growth: 15 };
  let weightedSum = 0;
  let weightTotal = 0;
  let known = 0;
  for (const key of keys) {
    const val = scores?.[key];
    const w = weights?.[key] ?? defaultWeights[key];
    if (typeof val === "number" && Number.isFinite(val) && typeof w === "number" && w > 0) {
      weightedSum += val * w;
      weightTotal += w;
      known += 1;
    }
  }
  return {
    average: weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 10) / 10 : null,
    known,
    total: keys.length,
  };
}

function toUtcDay(value) {
  if (value == null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
  }
  if (typeof value === "number") return toUtcDay(new Date(value));
  if (typeof value === "string") {
    const day = value.slice(0, 10);
    const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!parsed) return null;
    return Date.UTC(Number(parsed[1]), Number(parsed[2]) - 1, Number(parsed[3]));
  }
  return null;
}

export function isDateStale(isoDate, nowDate, maxDays = 14) {
  const then = toUtcDay(isoDate);
  if (then == null) return false;
  const now = toUtcDay(nowDate ?? new Date());
  if (now == null) return false;
  return (now - then) / 86400000 > maxDays;
}

export function resolveGearPrice(gearItem, entityIndex, pricesData, nowDate) {
  const firstEntity = parseEntityTokens(gearItem?.item ?? "", entityIndex)
    .find((segment) => segment.type === "entity");
  const entity = firstEntity?.entity ?? null;
  const ninja = entity && PRICEABLE_KINDS.has(entity.kind)
    ? pricesData?.items?.[entity.id]
    : null;
  if (ninja != null) {
    return {
      value: ninja.value ?? null,
      currency: ninja.currency ?? null,
      source: "ninja",
      date: pricesData?.fetched_at ?? null,
      stale: false,
    };
  }
  return {
    value: gearItem?.price?.value ?? null,
    currency: gearItem?.price?.currency ?? null,
    source: "build",
    date: gearItem?.price?.date ?? null,
    stale: isDateStale(gearItem?.price?.date, nowDate, 14),
  };
}

export function evaluateDefenseGaps(audit, defenseFloor) {
  const checks = [
    ["fire", audit?.res?.fire, defenseFloor?.res_min],
    ["cold", audit?.res?.cold, defenseFloor?.res_min],
    ["lightning", audit?.res?.lightning, defenseFloor?.res_min],
    ["chaos", audit?.res?.chaos, defenseFloor?.chaos_min],
    ["life", audit?.life, defenseFloor?.life_min],
  ];
  return checks.map(([key, actual, target]) => ({
    key,
    actual: actual ?? null,
    target: target ?? null,
    status: actual == null || target == null ? "unknown" : actual >= target ? "ok" : "fail",
    displayActual: formatMetric(actual ?? null),
  }));
}

export function computeBuildFreshness(build, meta, nowDate) {
  const isArchived = build?.league !== meta?.current_league;
  return {
    isArchived,
    isPatchStale: !isArchived && build?.patch !== meta?.current_patch,
    isPriceStale: isDateStale(build?.price_snapshot_date, nowDate, 14),
  };
}

function lookupBuildSlugs(buildEntityMap, entityId) {
  if (!buildEntityMap || entityId == null) return [];
  const value = buildEntityMap instanceof Map
    ? buildEntityMap.get(entityId)
    : buildEntityMap[entityId];
  if (value == null) return [];
  if (typeof value === "string") return [value];
  return [...value];
}

export function searchBuildsAndEntities(query, buildsIndex, entities, buildEntityMap) {
  const needle = typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!needle) return { builds: [], entities: [] };
  const builds = (Array.isArray(buildsIndex) ? buildsIndex : []).filter((build) =>
    [build?.title, build?.slug, build?.class, build?.ascendancy]
      .some((field) => typeof field === "string" && field.toLowerCase().includes(needle)));
  const matchedEntities = (Array.isArray(entities) ? entities : [])
    .filter((entity) => [entity?.name, entity?.name_zh]
      .some((field) => typeof field === "string" && field.toLowerCase().includes(needle)))
    .map((entity) => ({ ...entity, buildSlugs: lookupBuildSlugs(buildEntityMap, entity.id) }));
  return { builds, entities: matchedEntities };
}
