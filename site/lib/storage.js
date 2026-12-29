// localStorage persistence + safe progress JSON export/import.
// Zero-build ES module: browser + Node, no imports. Every function takes an
// optional storage ({ getItem, setItem, removeItem }); it defaults to
// globalThis.localStorage and degrades to defaults when unavailable.
//
// Security invariant (P0): pairing_token is never exported and is stripped
// on import. Only the three known keys below are ever read or written.

export const STORAGE_KEYS = {
  checklist: "poebgd:checklist",
  font: "poebgd:font",
  recent: "poebgd:recent",
};

const FONT_TIERS = new Set(["fs-sm", "fs-md", "fs-lg"]);
const MAX_RECENT = 20;

function resolveStorage(storage) {
  if (storage !== undefined) return storage ?? null;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readRaw(storage, key) {
  try {
    return resolveStorage(storage)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(storage, key, value) {
  const target = resolveStorage(storage);
  if (!target) return false;
  target.setItem(key, value);
  return true;
}

function readJson(storage, key) {
  const raw = readRaw(storage, key);
  if (typeof raw !== "string" || raw === "") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

// Drop anything that could carry the pairing token into an export/import.
function sanitizeChecklist(value) {
  const checklist = {};
  if (!isPlainObject(value)) return checklist;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "boolean") continue;
    if (key.includes("pairing_token")) continue;
    checklist[key] = entry;
  }
  return checklist;
}

function normalizeRecentEntry(entry) {
  if (typeof entry === "string" && entry !== "") return { slug: entry, visitedAt: null };
  if (isPlainObject(entry) && typeof entry.slug === "string" && entry.slug !== "") {
    const visitedAt = entry.visitedAt ?? entry.at ?? null;
    return { slug: entry.slug, visitedAt: typeof visitedAt === "string" ? visitedAt : null };
  }
  return null;
}

function sanitizeRecent(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const recent = [];
  for (const entry of value) {
    const normalized = normalizeRecentEntry(entry);
    if (!normalized || normalized.slug.includes("pairing_token")) continue;
    if (seen.has(normalized.slug)) continue;
    seen.add(normalized.slug);
    recent.push(normalized);
    if (recent.length >= MAX_RECENT) break;
  }
  return recent;
}

export function makeChecklistKey(buildSlug, itemId) {
  return `${buildSlug}:${itemId}`;
}

export function getChecklistState(storage) {
  return sanitizeChecklist(readJson(storage, STORAGE_KEYS.checklist));
}

export function toggleChecklistItem(buildSlug, itemId, checked, storage) {
  const checklist = getChecklistState(storage);
  checklist[makeChecklistKey(buildSlug, itemId)] = checked === true;
  try {
    writeRaw(storage, STORAGE_KEYS.checklist, JSON.stringify(checklist));
  } catch {
    // Persistence is best-effort; the in-memory state is still returned.
  }
  return checklist;
}

export function getFontTier(storage) {
  const tier = readRaw(storage, STORAGE_KEYS.font);
  return FONT_TIERS.has(tier) ? tier : "fs-md";
}

export function setFontTier(tier, storage) {
  if (!FONT_TIERS.has(tier)) return getFontTier(storage);
  try {
    writeRaw(storage, STORAGE_KEYS.font, tier);
  } catch {
    // Best-effort, as above.
  }
  return tier;
}

export function getRecentBuilds(storage) {
  return sanitizeRecent(readJson(storage, STORAGE_KEYS.recent));
}

export function recordRecentBuild(slug, storage, nowIso) {
  const visitedAt = typeof nowIso === "string" ? nowIso : new Date().toISOString();
  const recent = sanitizeRecent([{ slug, visitedAt }, ...getRecentBuilds(storage)]);
  try {
    writeRaw(storage, STORAGE_KEYS.recent, JSON.stringify(recent));
  } catch {
    // Best-effort, as above.
  }
  return recent;
}

export function exportProgress(storage, nowIso) {
  return {
    version: 1,
    exportedAt: typeof nowIso === "string" ? nowIso : new Date().toISOString(),
    checklist: getChecklistState(storage),
    font: getFontTier(storage),
    recent: getRecentBuilds(storage),
  };
}

export function importProgress(raw, storage) {
  let data = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      return { ok: false, error: "invalid JSON" };
    }
  }
  if (!isPlainObject(data)) return { ok: false, error: "progress must be an object" };
  if (data.version !== 1) return { ok: false, error: "unsupported progress version" };

  // pairing_token (and any other unknown field) is ignored, never written.
  let importedChecklistCount = 0;
  try {
    if (isPlainObject(data.checklist)) {
      const checklist = sanitizeChecklist(data.checklist);
      importedChecklistCount = Object.keys(checklist).length;
      writeRaw(storage, STORAGE_KEYS.checklist, JSON.stringify(checklist));
    }
    if (FONT_TIERS.has(data.font)) writeRaw(storage, STORAGE_KEYS.font, data.font);
    if (Array.isArray(data.recent)) {
      writeRaw(storage, STORAGE_KEYS.recent, JSON.stringify(sanitizeRecent(data.recent)));
    }
  } catch {
    return { ok: false, error: "storage write failed" };
  }
  return { ok: true, importedChecklistCount };
}
