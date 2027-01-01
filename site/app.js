// Variant B (Rail + Focus Panes) frontend entry. Zero-build ES module.
// All JSON/entity/query strings reach the DOM via textContent/createElement
// only — never innerHTML — and hrefs are set only after isSafeHttpUrl.
import {
  mergeVariant, indexEntities, parseEntityTokens, formatMetric,
  computeWeightedScore, resolveGearPrice, evaluateDefenseGaps,
  computeBuildFreshness, searchBuildsAndEntities,
} from "./lib/build-model.js";
import { resolveGearTrade } from "./lib/trade.js";
import {
  getChecklistState, toggleChecklistItem, getFontTier, setFontTier,
  getRecentBuilds, recordRecentBuild, exportProgress, importProgress,
} from "./lib/storage.js";
import {
  decodePobCode, parsePobXml, comparePobWithBuild,
} from "./pob-parser.js";
import { computeTreeDiff, mountTreeCanvas } from "./tree-canvas.js";

// ---- Pure view helpers (exported for Node tests) ----

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function isSafeHttpUrl(url) {
  if (typeof url !== "string" || url.trim() === "") return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:")
      && parsed.hostname !== "";
  } catch {
    return false;
  }
}

export function parseBuildSlug(searchString) {
  if (typeof searchString !== "string") return null;
  const slug = new URLSearchParams(
    searchString.startsWith("?") ? searchString.slice(1) : searchString,
  ).get("slug");
  return slug != null && /^[a-z0-9][a-z0-9-]*$/.test(slug) ? slug : null;
}

export function formatPriceDisplay(priceInfo) {
  const value = priceInfo?.value == null ? "?" : String(priceInfo.value);
  const currency = typeof priceInfo?.currency === "string" && priceInfo.currency !== ""
    ? ` ${priceInfo.currency}` : "";
  const source = typeof priceInfo?.source === "string" && priceInfo.source !== ""
    ? ` (${priceInfo.source})` : "";
  const stale = priceInfo?.stale === true ? " !" : "";
  return `${value}${currency}${source}${stale}`;
}

export function buildEntityMapFromBuilds(builds, entityIndex) {
  const map = new Map();
  const index = Array.isArray(entityIndex) ? indexEntities(entityIndex) : entityIndex;
  const scan = (value, slug) => {
    if (typeof value === "string") {
      if (!value.includes("[[")) return;
      for (const segment of parseEntityTokens(value, index)) {
        if (segment.type !== "entity" || segment.entity?.id == null) continue;
        const slugs = map.get(segment.entity.id) ?? [];
        if (!slugs.includes(slug)) slugs.push(slug);
        map.set(segment.entity.id, slugs);
      }
    } else if (Array.isArray(value)) {
      for (const item of value) scan(item, slug);
    } else if (value != null && typeof value === "object") {
      for (const item of Object.values(value)) scan(item, slug);
    }
  };
  for (const build of Array.isArray(builds) ? builds : []) {
    if (build == null || typeof build.slug !== "string" || build.slug === "") continue;
    scan(build, build.slug);
  }
  return map;
}

// ---- DOM helpers (browser only; not called at import time) ----

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function safeLink(href, text, className) {
  const node = el("a", className, text);
  if (isSafeHttpUrl(href)) {
    node.href = href;
    node.target = "_blank";
    node.rel = "noopener noreferrer";
  }
  return node;
}

const ENTITY_KIND_LABELS = {
  skill_gem: "技能寶石",
  support_gem: "輔助寶石",
  lineage_gem: "傳承輔助",
  unique: "傳奇裝備",
  base: "基底裝備",
  rune: "符文",
  soul_core: "魂核",
  keystone: "關鍵天賦",
  notable: "核心大點",
  ascendancy: "昇華",
  anoint: "塗油",
};

const HOVER_DETAIL_KINDS = new Set([
  "skill_gem", "support_gem", "lineage_gem", "unique",
  "notable", "keystone", "ascendancy", "anoint",
]);

let entityTooltipEl = null;
let entityTooltipHideTimer = null;

function cancelEntityTooltipHide() {
  if (entityTooltipHideTimer != null) {
    clearTimeout(entityTooltipHideTimer);
    entityTooltipHideTimer = null;
  }
}

function ensureEntityTooltip() {
  if (typeof document === "undefined") return null;
  if (entityTooltipEl != null && document.body.contains(entityTooltipEl)) {
    return entityTooltipEl;
  }
  entityTooltipEl = el("div", "entity-tooltip");
  entityTooltipEl.hidden = true;
  entityTooltipEl.setAttribute("role", "tooltip");
  // Tall verbatim stat blocks scroll inside the tooltip; keep it open
  // while the pointer is over it.
  entityTooltipEl.addEventListener("pointerenter", cancelEntityTooltipHide);
  entityTooltipEl.addEventListener("pointerleave", hideEntityTooltip);
  document.body.append(entityTooltipEl);
  return entityTooltipEl;
}

function positionEntityTooltip(tip, clientX, clientY) {
  const pad = 12;
  const maxLeft = Math.max(pad, window.innerWidth - tip.offsetWidth - pad);
  const maxTop = Math.max(pad, window.innerHeight - tip.offsetHeight - pad);
  const left = Math.min(Math.max(clientX + 14, pad), maxLeft);
  const top = clientY + 18 + tip.offsetHeight > window.innerHeight - pad
    ? Math.max(pad, clientY - tip.offsetHeight - 12)
    : Math.min(Math.max(clientY + 14, pad), maxTop);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function showEntityTooltip(entity, poe2dbUrl, anchorOrEvent) {
  const tip = ensureEntityTooltip();
  if (tip == null || entity == null) return;
  cancelEntityTooltipHide();
  tip.replaceChildren();
  const header = el("div", "entity-tooltip-head");
  header.append(el("span",
    entity.kind?.endsWith("_gem") ? "entity-tooltip-name is-gem" : "entity-tooltip-name",
    entity.name ?? "?"));
  if (typeof entity.name_zh === "string" && entity.name_zh !== "") {
    header.append(el("span", "zh-sub", entity.name_zh));
  }
  header.append(el("span", "badge", ENTITY_KIND_LABELS[entity.kind] ?? entity.kind ?? "?"));
  tip.append(header);

  const detail = entity.detail;
  if (Array.isArray(detail?.tags) && detail.tags.length > 0) {
    const tagRow = el("div", "entity-tooltip-tags");
    for (const tag of detail.tags) tagRow.append(el("span", "badge", tag));
    tip.append(tagRow);
  }
  if (typeof detail?.summary === "string" && detail.summary !== "") {
    tip.append(el("div", "entity-tooltip-summary", detail.summary));
  }
  if (Array.isArray(detail?.stats) && detail.stats.length > 0) {
    const list = el("ul", "plain entity-tooltip-stats");
    for (const stat of detail.stats) list.append(el("li", null, stat));
    tip.append(list);
  }
  if (poe2dbUrl != null && isSafeHttpUrl(poe2dbUrl)) {
    tip.append(el("div", "entity-tooltip-hint dim", "點擊前往 poe2db ↗"));
  }
  tip.hidden = false;
  if (anchorOrEvent != null && typeof anchorOrEvent.clientX === "number") {
    positionEntityTooltip(tip, anchorOrEvent.clientX, anchorOrEvent.clientY);
  } else if (anchorOrEvent instanceof HTMLElement) {
    const rect = anchorOrEvent.getBoundingClientRect();
    positionEntityTooltip(tip, rect.left, rect.bottom);
  }
}

function hideEntityTooltip() {
  cancelEntityTooltipHide();
  if (entityTooltipEl != null) entityTooltipEl.hidden = true;
}

function scheduleHideEntityTooltip() {
  cancelEntityTooltipHide();
  entityTooltipHideTimer = setTimeout(hideEntityTooltip, 250);
}

function attachEntityHover(node, entity, poe2dbUrl) {
  if (entity == null) return;
  if (entity.detail == null && !HOVER_DETAIL_KINDS.has(entity.kind)) return;
  node.classList.add("entity-hoverable");
  if (node.tagName !== "A") node.tabIndex = 0;
  node.addEventListener("pointerenter", (event) => showEntityTooltip(entity, poe2dbUrl, event));
  node.addEventListener("pointermove", (event) => {
    if (entityTooltipEl != null && !entityTooltipEl.hidden) {
      positionEntityTooltip(entityTooltipEl, event.clientX, event.clientY);
    }
  });
  node.addEventListener("pointerleave", scheduleHideEntityTooltip);
  node.addEventListener("focus", () => showEntityTooltip(entity, poe2dbUrl, node));
  node.addEventListener("blur", hideEntityTooltip);
}

function renderRichText(text, entityIndex) {
  const span = el("span");
  for (const segment of parseEntityTokens(typeof text === "string" ? text : "", entityIndex)) {
    if (segment.type === "text") {
      span.append(document.createTextNode(segment.text));
      continue;
    }
    const entity = segment.entity;
    const label = entity?.name ?? segment.name;
    const isGem = typeof entity?.kind === "string" && entity.kind.endsWith("_gem");
    const node = segment.poe2dbUrl != null && isSafeHttpUrl(segment.poe2dbUrl)
      ? safeLink(segment.poe2dbUrl, label, isGem ? "entity entity-gem" : "entity")
      : el("span", isGem ? "entity entity-gem" : "entity", label);
    attachEntityHover(node, entity, segment.poe2dbUrl);
    span.append(node);
    if (typeof entity?.name_zh === "string" && entity.name_zh !== "") {
      span.append(el("span", "zh-sub", entity.name_zh));
    }
    if (entity == null) span.append(el("span", "flag-unknown", " ?"));
  }
  return span;
}

function listPanel(title, items, renderItem) {
  const panel = el("div", "panel");
  panel.append(el("h2", null, title));
  if (!Array.isArray(items) || items.length === 0) {
    panel.append(el("div", "state", "無資料 ?"));
    return panel;
  }
  const list = el("ul", "plain");
  for (const item of items) {
    const li = el("li");
    li.append(renderItem(item));
    list.append(li);
  }
  panel.append(list);
  return panel;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function fetchJsonOrNull(url) {
  try {
    return await fetchJson(url);
  } catch {
    return null;
  }
}

function isSafeBuildFile(file) {
  return typeof file === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(file)
    && !file.includes("..");
}

async function loadCatalogData() {
  const [meta, index, entities] = await Promise.all([
    fetchJson("./data/meta.json"),
    fetchJson("./data/builds/index.json"),
    fetchJson("./data/entities.json"),
  ]);
  const buildsIndex = Array.isArray(index) ? index : [];
  const entityList = Array.isArray(entities) ? entities : [];
  const fullBuilds = (await Promise.all(buildsIndex.map(async (entry) => {
    if (!isSafeBuildFile(entry?.file)) return null;
    return fetchJsonOrNull(`./data/builds/${entry.file}`);
  }))).filter((build) => build != null);
  return {
    meta: meta ?? {},
    buildsIndex,
    entities: entityList,
    entityIndex: indexEntities(entityList),
    fullBuilds,
    buildEntityMap: buildEntityMapFromBuilds(fullBuilds, entityList),
  };
}

function applyFontTier(tier) {
  document.body.classList.remove("fs-sm", "fs-md", "fs-lg");
  document.body.classList.add(tier);
  for (const button of document.querySelectorAll("[data-font-tier]")) {
    button.classList.toggle("active", button.dataset.fontTier === tier);
    button.setAttribute("aria-pressed", String(button.dataset.fontTier === tier));
  }
}

function wireFontAndProgress(onImported) {
  applyFontTier(getFontTier());
  for (const button of document.querySelectorAll("[data-font-tier]")) {
    button.addEventListener("click", () => applyFontTier(setFontTier(button.dataset.fontTier)));
  }
  document.getElementById("export-progress")?.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(exportProgress(), null, 2)],
      { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = el("a");
    link.href = url;
    link.download = "poe2-progress.json";
    link.click();
    URL.revokeObjectURL(url);
  });
  const fileInput = document.getElementById("import-file");
  document.getElementById("import-progress")?.addEventListener("click", () => fileInput?.click());
  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    const result = importProgress(await file.text());
    if (result.ok) {
      applyFontTier(getFontTier());
      onImported?.();
    } else {
      window.alert(`匯入失敗：${result.error}`);
    }
  });
}

function isTypingTarget(target) {
  return target instanceof HTMLElement
    && (target.tagName === "INPUT" || target.tagName === "TEXTAREA"
      || target.tagName === "SELECT" || target.isContentEditable);
}

const SCORE_LABELS = [["value", "性價"], ["survival", "生存"], ["feel", "手感"], ["growth", "成長"]];

function scoreRow(scores, weights) {
  const row = el("div", "scores");
  const summary = computeWeightedScore(scores, weights);
  if (summary.average != null) {
    const avg = el("span", "score");
    avg.append(el("span", "score-label", "綜合"));
    const suffix = summary.known < summary.total ? ` (${summary.known}/${summary.total})` : "";
    avg.append(el("span", "num badge badge-gold", `${summary.average}${suffix}`));
    row.append(avg);
  }
  for (const [key, label] of SCORE_LABELS) {
    const item = el("span", "score");
    item.append(el("span", "score-label", label));
    item.append(el("span", "num", formatMetric(scores?.[key] ?? null)));
    row.append(item);
  }
  return row;
}

function freshnessBadges(entry, meta) {
  const freshness = computeBuildFreshness(entry, meta);
  const badges = [];
  if (freshness.isArchived) badges.push(el("span", "badge badge-bad", "封存賽季"));
  else if (freshness.isPatchStale) badges.push(el("span", "badge badge-warn", "! 版本未重驗"));
  return badges;
}

// ---- Catalog page ----

function entityResultRow(entity, buildsIndex) {
  const row = el("div", "entity-row");
  const name = el("span");
  const poe2dbUrl = typeof entity.poe2db_slug === "string" && entity.poe2db_slug !== ""
    ? `https://poe2db.tw/us/${entity.poe2db_slug}` : null;
  const linkNode = poe2dbUrl != null && isSafeHttpUrl(poe2dbUrl)
    ? safeLink(poe2dbUrl, entity.name ?? "?", entity.kind?.endsWith("_gem") ? "entity entity-gem" : "entity")
    : el("span", entity.kind?.endsWith("_gem") ? "entity entity-gem" : "entity", entity.name ?? "?");
  attachEntityHover(linkNode, entity, poe2dbUrl);
  name.append(linkNode);
  if (typeof entity.name_zh === "string" && entity.name_zh !== "") {
    name.append(el("span", "zh-sub", entity.name_zh));
  }
  row.append(name, el("span", "badge", entity.kind ?? "?"));
  const titleBySlug = new Map(buildsIndex.map((entry) => [entry?.slug, entry?.title]));
  for (const slug of entity.buildSlugs ?? []) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) continue;
    const chip = el("a", "chip", titleBySlug.get(slug) ?? slug);
    chip.href = `./build.html?slug=${encodeURIComponent(slug)}`;
    row.append(chip);
  }
  return row;
}

async function initCatalog() {
  const status = document.getElementById("status");
  const grid = document.getElementById("catalog-grid");
  const empty = document.getElementById("catalog-empty");
  const searchInput = document.getElementById("search-input");
  let leagueFilter = "current";
  let data = null;

  const render = () => {
    if (data == null) return;
    const query = searchInput.value.trim();
    const search = query === "" ? null
      : searchBuildsAndEntities(query, data.buildsIndex, data.entities, data.buildEntityMap);
    const matchedSlugs = search == null ? null
      : new Set(search.builds.map((entry) => entry?.slug));
    const visible = data.buildsIndex.filter((entry) => {
      if (leagueFilter === "current" && entry?.league !== data.meta.current_league) return false;
      return matchedSlugs == null || matchedSlugs.has(entry?.slug);
    });
    grid.replaceChildren(...visible.map((entry) => {
      const card = el("a", "card");
      card.href = `./build.html?slug=${encodeURIComponent(entry?.slug ?? "")}`;
      card.append(el("h2", null, entry?.title ?? "?"));
      card.append(el("div", "muted",
        [entry?.class, entry?.ascendancy].filter(Boolean).join(" · ") || "?"));
      const metaLine = el("div", "meta-line");
      metaLine.append(el("span", "badge", `${entry?.league ?? "?"} · ${entry?.patch ?? "?"}`));
      if (entry?.evidence_grade) {
        metaLine.append(el("span", "badge badge-gold", entry.evidence_grade));
      }
      if (entry?.unresolved_contradictions > 0) {
        metaLine.append(el("span", "badge badge-warn", `! 矛盾 ${entry.unresolved_contradictions}`));
      }
      metaLine.append(...freshnessBadges(entry, data.meta));
      card.append(metaLine, scoreRow(entry?.scores));
      return card;
    }));
    empty.hidden = visible.length > 0;
    empty.textContent = data.buildsIndex.length === 0
      ? "尚無流派。" : "無符合條件的流派。";
    const entitySection = document.getElementById("entity-section");
    const entityResults = document.getElementById("entity-results");
    const matchedEntities = search?.entities ?? [];
    entitySection.hidden = matchedEntities.length === 0;
    entityResults.replaceChildren(
      ...matchedEntities.map((entity) => entityResultRow(entity, data.buildsIndex)));
    const recent = getRecentBuilds()
      .map((entry) => data.buildsIndex.find((build) => build?.slug === entry.slug))
      .filter((entry) => entry != null);
    document.getElementById("recent-section").hidden = recent.length === 0;
    document.getElementById("recent-strip").replaceChildren(...recent.map((entry) => {
      const chip = el("a", "chip", entry.title ?? entry.slug);
      chip.href = `./build.html?slug=${encodeURIComponent(entry.slug)}`;
      return chip;
    }));
  };

  wireFontAndProgress(render);
  searchInput.addEventListener("input", render);
  for (const button of document.querySelectorAll("[data-league-filter]")) {
    button.addEventListener("click", () => {
      leagueFilter = button.dataset.leagueFilter;
      for (const other of document.querySelectorAll("[data-league-filter]")) {
        other.setAttribute("aria-pressed", String(other === button));
        other.classList.toggle("active", other === button);
      }
      render();
    });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !isTypingTarget(event.target)) {
      event.preventDefault();
      searchInput.focus();
    }
  });

  try {
    data = await loadCatalogData();
    document.getElementById("meta-badge").textContent =
      `${data.meta.current_league ?? "?"} · ${data.meta.current_patch ?? "?"}`;
    status.hidden = true;
    render();
  } catch (error) {
    status.className = "state state-error";
    status.textContent = `載入失敗：${error.message}`;
  }
}

// ---- Detail page ----

const STAGE_LABELS = { budget: "1 預算", mid: "2 中期", endgame: "3 終局" };

function stageVisible(item, budget) {
  return budget === "all" || item?.stage === budget;
}

function makeTable(headers, rows) {
  const scroll = el("div", "table-scroll");
  const table = el("table");
  const head = el("tr");
  for (const header of headers) head.append(el("th", null, header));
  table.append(head);
  for (const cells of rows) {
    const tr = el("tr");
    for (const cell of cells) {
      const td = el("td");
      td.append(cell instanceof Node ? cell : document.createTextNode(String(cell ?? "?")));
      tr.append(td);
    }
    table.append(tr);
  }
  scroll.append(table);
  return scroll;
}

function tablePanel(title, headers, rows) {
  const panel = el("div", "panel");
  panel.append(el("h2", null, title));
  if (rows.length === 0) {
    panel.append(el("div", "state", "無資料 ?"));
    return panel;
  }
  panel.append(makeTable(headers, rows));
  return panel;
}

function flagCell(status) {
  if (status === "ok") return el("span", "flag-ok", "✓");
  if (status === "fail") return el("span", "flag-bad", "✗");
  return el("span", "flag-unknown", "?");
}

function pobComparisonPanel(comparison) {
  const panel = el("div", "panel");
  panel.append(el("h2", null, "PoB2 對照結果"));
  panel.append(el("h3", null, "裝備逐槽"));
  panel.append(comparison.gearChecks.length > 0
    ? makeTable(["部位", "預期", "實際", "狀態"],
      comparison.gearChecks.map((check) => [
        check.slot ?? "?", check.expected ?? "?", check.actual ?? "?",
        flagCell(check.status),
      ]))
    : el("div", "state", "無資料 ?"));
  panel.append(el("h3", null, "技能串法逐組"));
  panel.append(comparison.skillChecks.length > 0
    ? makeTable(["技能", "已配", "缺失", "狀態"],
      comparison.skillChecks.map((check) => [
        check.expected ?? "?",
        check.matched.length > 0 ? check.matched.join(" · ") : "—",
        check.missing.length > 0 ? check.missing.join(" · ") : "—",
        flagCell(check.status),
      ]))
    : el("div", "state", "無資料 ?"));
  panel.append(el("h3", null, "Config 灌水開關"));
  if (comparison.configWarnings.length > 0) {
    const list = el("ul", "plain");
    for (const warning of comparison.configWarnings) {
      const li = el("li");
      li.append(el("span", "flag-warn", "! "),
        document.createTextNode(warning.label ?? warning.name ?? "?"));
      list.append(li);
    }
    panel.append(list);
  } else {
    const row = el("div");
    row.append(el("span", "flag-ok", "✓ "),
      document.createTextNode("無灌水開關"));
    panel.append(row);
  }
  return panel;
}

function renderOverview(build, state) {
  const pob = state.pob ?? null;
  const audit = pob != null ? pob.comparison.auditOverride : build.audit ?? {};
  const pane = document.getElementById("pane-overview");
  const kpiPanel = el("div", "panel");
  kpiPanel.append(el("h2", null, "審計指標"));
  const grid = el("div", "kpi-grid");
  const kpis = [
    ["DPS", audit.dps?.value], ["EHP", audit.ehp?.value],
    ["Phys Max Hit", audit.max_hit?.phys],
    ["Elemental Max Hit", audit.max_hit?.elemental],
    ["Chaos Max Hit", audit.max_hit?.chaos],
    ["Life", audit.life], ["ES", audit.es],
    ["Fire Res", audit.res?.fire], ["Cold Res", audit.res?.cold],
    ["Lightning Res", audit.res?.lightning], ["Chaos Res", audit.res?.chaos],
    ...(pob != null
      ? [["Spirit", audit.spirit], ["Spirit 未保留", audit.spiritUnreserved]]
      : []),
  ];
  for (const [label, value] of kpis) {
    const kpi = el("div", "kpi");
    kpi.append(el("div", "kpi-label", label));
    kpi.append(el("div", "kpi-value num", formatMetric(value ?? null)));
    grid.append(kpi);
  }
  kpiPanel.append(grid);
  if (pob != null) {
    const parsed = pob.parsed;
    kpiPanel.append(el("div", "muted",
      [parsed.className, parsed.ascendancy,
        parsed.level != null ? `Lv ${parsed.level}` : null]
        .filter(Boolean).join(" · ") || "?"));
  } else if (Array.isArray(audit.config) && audit.config.length > 0) {
    kpiPanel.append(el("div", "muted", `設定：${audit.config.join(" · ")}`));
  }

  const gapLabels = {
    fire: "Fire Res", cold: "Cold Res", lightning: "Lightning Res",
    chaos: "Chaos Res", life: "Life", spirit: "Spirit 未保留",
  };
  const gaps = pob != null
    ? pob.comparison.defenseGaps
    : evaluateDefenseGaps(audit, build.defense_floor);
  const gapRows = gaps.map((gap) => [
    gapLabels[gap.key] ?? gap.key,
    el("span", "num", gap.displayActual),
    el("span", "num", formatMetric(gap.target)),
    flagCell(gap.status),
  ]);
  const gapPanel = tablePanel("防禦缺口", ["項目", "現況", "門檻", "狀態"], gapRows);
  if (pob != null) {
    const sourceRow = el("div", "pob-source");
    sourceRow.append(el("span", "badge badge-ok", "來源：已匯入 PoB2"));
    const clearButton = el("button", null, "清除匯入");
    clearButton.type = "button";
    clearButton.addEventListener("click", () => state.clearPob?.());
    sourceRow.append(clearButton);
    gapPanel.insertBefore(sourceRow, gapPanel.children[1] ?? null);
  }

  const checklistState = getChecklistState();
  const checklistPanel = el("div", "panel checklist");
  checklistPanel.append(el("h2", null, "行動檢核"));
  const items = (build.checklist ?? []).filter((item) => stageVisible(item, state.budget));
  if (items.length === 0) {
    checklistPanel.append(el("div", "state", "無資料 ?"));
  } else {
    const list = el("ul", "plain");
    for (const item of items) {
      const li = el("li");
      const label = el("label");
      const checkbox = el("input");
      checkbox.type = "checkbox";
      checkbox.checked = checklistState[`${build.slug}:${item.id}`] === true;
      checkbox.addEventListener("change", () => {
        toggleChecklistItem(build.slug, item.id, checkbox.checked);
      });
      label.append(checkbox, renderRichText(item.label ?? "?", state.entityIndex),
        el("span", "badge", STAGE_LABELS[item.stage] ?? item.stage ?? "?"));
      li.append(label);
      list.append(li);
    }
    checklistPanel.append(list);
  }

  pane.replaceChildren(
    kpiPanel,
    gapPanel,
    ...(pob != null ? [pobComparisonPanel(pob.comparison)] : []),
    checklistPanel,
    listPanel("避開地圖詞綴", build.playstyle?.avoid_mods, (mod) => {
      const row = el("span");
      row.append(el("span", "flag-bad", "✗ "), renderRichText(mod, state.entityIndex));
      return row;
    }),
    listPanel("瓶頸", audit.bottlenecks, (item) => {
      const row = el("span");
      row.append(el("span", "flag-warn", "! "), renderRichText(item, state.entityIndex));
      return row;
    }),
  );
}

function renderGear(build, state) {
  const pane = document.getElementById("pane-gear");
  const skills = Array.isArray(build.skills) ? build.skills : [];
  const knownSpirit = skills.reduce(
    (sum, skill) => sum + (typeof skill?.spirit === "number" ? skill.spirit : 0), 0);
  const hasUnknownSpirit = skills.some((skill) => typeof skill?.spirit !== "number");
  const skillRows = skills.map((skill) => {
    const supports = el("span");
    const sorted = [...(skill.supports ?? [])]
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
    sorted.forEach((support, index) => {
      if (index > 0) supports.append(document.createTextNode(" · "));
      supports.append(el("span", "num dim", `${formatMetric(support.priority ?? null)}. `));
      supports.append(renderRichText(support.gem ?? "?", state.entityIndex));
      if (support.alt) {
        supports.append(document.createTextNode(" / "));
        supports.append(renderRichText(support.alt, state.entityIndex));
      }
    });
    if (sorted.length === 0) supports.textContent = "?";
    return [renderRichText(skill.gem ?? "?", state.entityIndex),
      skill.role ?? "?", supports,
      el("span", "num", formatMetric(skill.spirit ?? null))];
  });
  const skillPanel = tablePanel("技能與 Spirit", ["技能", "定位", "輔助（優先序）", "Spirit"], skillRows);
  skillPanel.append(el("div", "muted",
    `Spirit 總計：${hasUnknownSpirit ? `${knownSpirit} + ?` : knownSpirit}`));

  const gearRows = (build.gear ?? [])
    .filter((item) => stageVisible(item, state.budget))
    .map((item) => {
      const itemCell = el("span");
      itemCell.append(renderRichText(item.item ?? "?", state.entityIndex));
      if (Array.isArray(item.mods) && item.mods.length > 0) {
        const mods = el("div", "muted");
        item.mods.forEach((mod, index) => {
          if (index > 0) mods.append(document.createTextNode(" · "));
          mods.append(renderRichText(mod, state.entityIndex));
        });
        itemCell.append(mods);
      }
      const price = resolveGearPrice(item, state.entityIndex, state.prices);
      const priceCell = el("span");
      priceCell.append(el("span", "price num", formatPriceDisplay(price)));
      if (price.date) priceCell.append(el("div", "dim", price.date));
      const trade = resolveGearTrade(item);
      const tradeCell = el("span");
      if ((trade.mode === "url" || trade.mode === "query") && isSafeHttpUrl(trade.url)) {
        tradeCell.append(safeLink(trade.url, "Trade2 ↗"));
      } else if (typeof trade.fallbackText === "string" && trade.fallbackText !== "") {
        tradeCell.append(el("span", "copy-fallback", trade.fallbackText));
        const copy = el("button", null, "複製");
        copy.type = "button";
        copy.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(trade.fallbackText);
            copy.textContent = "✓ 已複製";
          } catch {
            copy.textContent = "! 複製失敗";
          }
        });
        tradeCell.append(document.createTextNode(" "), copy);
      } else {
        tradeCell.append(el("span", "flag-unknown", "?"));
      }
      return [item.slot ?? "?", STAGE_LABELS[item.stage] ?? item.stage ?? "?",
        itemCell, priceCell, tradeCell];
    });

  pane.replaceChildren(skillPanel,
    tablePanel("裝備", ["部位", "階段", "物品", "價格", "交易"], gearRows));
}

// Previous canvas mount; destroyed on every re-render so its observers and
// listeners do not leak across pane rebuilds.
let treeCanvasHandle = null;

function renderTree(build, state) {
  treeCanvasHandle?.destroy();
  treeCanvasHandle = null;
  const pane = document.getElementById("pane-tree");
  const tree = build.tree ?? {};
  const treePanel = el("div", "panel");
  treePanel.append(el("h2", null, "天賦樹"));
  if (isSafeHttpUrl(tree.pob_tree_url)) {
    treePanel.append(safeLink(tree.pob_tree_url, "PoB 天賦樹 ↗"));
  }
  if (typeof tree.tree_image === "string"
      && /^[A-Za-z0-9][A-Za-z0-9/_.-]*\.(webp|png|jpg|jpeg|svg)$/.test(tree.tree_image)
      && !tree.tree_image.includes("..")) {
    const image = el("img", "tree-image");
    image.src = `./data/${tree.tree_image}`;
    image.alt = "天賦樹";
    image.loading = "lazy";
    treePanel.append(image);
  }
  const facts = el("ul", "plain");
  const fact = (label, value) => {
    const li = el("li");
    li.append(el("span", "dim", `${label}：`));
    li.append(value instanceof Node ? value : document.createTextNode(value));
    facts.append(li);
  };
  fact("Keystones", (tree.keystones ?? []).length > 0
    ? renderRichText(tree.keystones.join(" · "), state.entityIndex) : "?");
  fact("昇華順序", (tree.ascendancy_order ?? []).length > 0
    ? renderRichText(tree.ascendancy_order.join(" → "), state.entityIndex) : "?");
  fact("Anoint", tree.anoint ? renderRichText(tree.anoint, state.entityIndex) : "?");
  treePanel.append(facts);
  const buildNodes = (Array.isArray(tree.nodes) ? tree.nodes : [])
    .filter((id) => Number.isInteger(id));
  const userNodes = state.pob?.parsed?.treeNodes ?? null;
  const treeNodeCount = state.treeData?.nodes != null
    && typeof state.treeData.nodes === "object"
    ? Object.keys(state.treeData.nodes).length : 0;
  if (treeNodeCount > 0) {
    const mountPoint = el("div");
    treePanel.append(mountPoint);
    treeCanvasHandle = mountTreeCanvas(mountPoint, {
      treeData: state.treeData,
      buildNodes,
      userNodes,
      progression: Array.isArray(tree.progression) ? tree.progression : null,
      renderNote: (text) => renderRichText(text, state.entityIndex),
    });
  } else {
    treePanel.append(el("div", "muted", "尚未載入天賦樹座標檔 data/tree.json；可透過 scripts/build_tree_json.py 匯入 MIT PoB2 樹資料。"));
    if (userNodes != null) {
      const { counts } = computeTreeDiff(buildNodes, userNodes);
      treePanel.append(el("div", "tree-legend",
        `已點 ${counts.matched} · 漏點 ${counts.missing} · 多點 ${counts.extra}`));
    }
  }

  const levelingRows = (build.leveling ?? []).map((item) => [
    item.range ?? "?", renderRichText(item.note ?? "?", state.entityIndex)]);
  const playstylePanel = el("div", "panel");
  playstylePanel.append(el("h2", null, "操作"));
  playstylePanel.append(el("div", "num",
    `Mapping 按鍵 ${formatMetric(build.buttons?.mapping ?? null)} · `
    + `Boss 按鍵 ${formatMetric(build.buttons?.boss ?? null)}`));
  const rotation = el("ul", "plain");
  for (const step of build.playstyle?.rotation ?? []) {
    const li = el("li");
    li.append(renderRichText(step, state.entityIndex));
    rotation.append(li);
  }
  if (rotation.childNodes.length > 0) playstylePanel.append(rotation);

  pane.replaceChildren(
    treePanel,
    tablePanel("升級里程碑", ["等級", "重點"], levelingRows),
    playstylePanel,
    listPanel("常見失誤", build.playstyle?.pitfalls,
      (item) => renderRichText(item, state.entityIndex)),
  );
}

const CONFIDENCE_LABELS = { high: "高", medium: "中", low: "低" };
const EVIDENCE_TYPE_LABELS = {
  creator_claim: "作者宣稱",
  site_inference: "本站推論",
  pob_audit: "PoB 審計",
  played: "實機遊玩",
};
const CHANGELOG_TYPE_LABELS = {
  patch: "版本",
  planner: "配置",
  price: "價格",
  rating: "評分",
  source: "來源",
};
const RATING_EFFECT_LABELS = { kept: "評分不變", changed: "評分異動", unknown: "影響未知" };

function renderAudit(build, state) {
  const pane = document.getElementById("pane-audit");
  const decision = build.decision ?? {};
  const hasConfidence = decision.confidence != null && typeof decision.confidence === "object";
  const scoreHeaders = hasConfidence ? ["面向", "分數", "權重", "信心"] : ["面向", "分數", "權重"];
  const scoreRows = SCORE_LABELS.map(([key, label]) => {
    const row = [
      label,
      el("span", "num", formatMetric(decision.scores?.[key] ?? null)),
      el("span", "num", formatMetric(decision.weights?.[key] ?? null)),
    ];
    if (hasConfidence) {
      const conf = decision.confidence?.[key];
      const badgeClass = conf === "high" ? "badge badge-ok"
        : conf === "medium" ? "badge badge-gold"
        : conf === "low" ? "badge badge-warn" : "badge";
      row.push(el("span", badgeClass, CONFIDENCE_LABELS[conf] ?? "?"));
    }
    return row;
  });
  const decisionPanel = tablePanel("決策評分", scoreHeaders, scoreRows);
  const weighted = computeWeightedScore(decision.scores, decision.weights);
  if (weighted.average != null) {
    const avgNote = weighted.known < weighted.total
      ? `加權平均：${weighted.average}（依 ${weighted.known}/${weighted.total} 個已知維度計算，未知維度不計分）`
      : `加權平均：${weighted.average}`;
    decisionPanel.append(el("div", "muted num", avgNote));
  }
  for (const line of decision.summary ?? []) {
    const row = el("div");
    row.append(renderRichText(line, state.entityIndex));
    decisionPanel.append(row);
  }
  const rejectedRows = (decision.rejected ?? []).map((item) => [
    renderRichText(item.name ?? "?", state.entityIndex),
    renderRichText(item.reason ?? "?", state.entityIndex)]);
  const adoptedRows = (build.source_audit?.adopted ?? []).map((item) => [
    item.creator ?? "?", renderRichText(item.why ?? "?", state.entityIndex)]);
  const sourceRejectedRows = (build.source_audit?.rejected ?? []).map((item) => [
    item.creator ?? "?", renderRichText(item.why ?? "?", state.entityIndex)]);

  const evidencePanel = el("div", "panel");
  evidencePanel.append(el("h2", null, "證據與來源檔"));
  const evidenceLine = el("div");
  evidenceLine.append(el("span", "badge badge-gold", build.evidence?.grade ?? "?"));
  if (build.verified_date) {
    evidenceLine.append(document.createTextNode(" "));
    evidenceLine.append(el("span", "badge", `查核 ${build.verified_date} · ${build.patch ?? "?"}`));
  }
  if (build.evidence?.note) {
    evidenceLine.append(document.createTextNode(" "));
    evidenceLine.append(renderRichText(build.evidence.note, state.entityIndex));
  }
  evidencePanel.append(evidenceLine);
  const verifiedAgainst = Array.isArray(build.evidence?.verified_against)
    ? build.evidence.verified_against : [];
  if (verifiedAgainst.length > 0) {
    const vaRows = verifiedAgainst.map((item) => {
      const typeCell = el("span");
      typeCell.append(el("span",
        item.type === "played" || item.type === "pob_audit" ? "badge badge-ok" : "badge",
        EVIDENCE_TYPE_LABELS[item.type] ?? item.type ?? "?"));
      if (item.derivative === true) {
        typeCell.append(document.createTextNode(" "));
        typeCell.append(el("span", "badge badge-warn", "轉載"));
      }
      const scopeCell = el("div");
      scopeCell.append(renderRichText(item.scope ?? "?", state.entityIndex));
      if (isSafeHttpUrl(item.url)) {
        scopeCell.append(document.createTextNode(" "));
        scopeCell.append(safeLink(item.url, "來源 ↗"));
      }
      return [typeCell, el("span", "num", item.date ?? "?"), scopeCell];
    });
    evidencePanel.append(tablePanel("逐項查核紀錄", ["類型", "日期", "範圍與連結"], vaRows));
  } else {
    for (const link of build.evidence?.links ?? []) {
      const row = el("div");
      row.append(isSafeHttpUrl(link) ? safeLink(link, link) : el("span", null, link));
      evidencePanel.append(row);
    }
  }
  const sourceFile = build.links?.source_file;
  if (typeof sourceFile === "string" && /^sources\/[A-Za-z0-9._/-]+$/.test(sourceFile)
      && !sourceFile.includes("..")) {
    const row = el("div");
    const download = el("a", null, "下載來源檔");
    download.href = `./data/${sourceFile}`;
    download.setAttribute("download", "");
    row.append(download);
    if (build.links?.source_format) {
      row.append(document.createTextNode(" "));
      row.append(el("span", "badge", build.links.source_format));
    }
    evidencePanel.append(row);
  }

  const panels = [decisionPanel];
  const contradictions = Array.isArray(build.contradictions) ? build.contradictions : [];
  if (contradictions.length > 0) {
    const cRows = contradictions.map((item) => {
      const statusBadge = item.status === "resolved"
        ? el("span", "badge badge-ok", "已解決")
        : el("span", "badge badge-warn", "未解決");
      return [
        statusBadge,
        renderRichText(item.claim_a ?? "?", state.entityIndex),
        renderRichText(item.claim_b ?? "?", state.entityIndex),
        item.resolution ? renderRichText(item.resolution, state.entityIndex) : el("span", "flag-unknown", "?"),
      ];
    });
    panels.push(tablePanel("矛盾與爭議紀錄", ["狀態", "說法 A", "說法 B", "結論"], cRows));
  }

  const changelog = Array.isArray(build.changelog) ? [...build.changelog].reverse() : [];
  const changelogPanel = el("div", "panel");
  changelogPanel.append(el("h2", null, "更新紀錄"));
  const renderLogItem = (entry) => {
    const row = el("div", "changelog-item");
    row.append(el("span", "num muted", entry.date ?? "?"));
    if (entry.type) {
      row.append(document.createTextNode(" "));
      row.append(el("span", "badge", CHANGELOG_TYPE_LABELS[entry.type] ?? entry.type));
    }
    if (entry.rating_effect) {
      row.append(document.createTextNode(" "));
      row.append(el("span", entry.rating_effect === "changed" ? "badge badge-warn" : "badge",
        RATING_EFFECT_LABELS[entry.rating_effect] ?? entry.rating_effect));
    }
    row.append(document.createTextNode(" "));
    row.append(renderRichText(entry.note ?? "?", state.entityIndex));
    return row;
  };
  if (changelog.length === 0) {
    changelogPanel.append(el("div", "state", "無更新紀錄 ?"));
  } else {
    changelogPanel.append(renderLogItem(changelog[0]));
    if (changelog.length > 1) {
      const details = el("details", "changelog-details");
      details.append(el("summary", "muted", `展開更早紀錄（${changelog.length - 1} 筆）`));
      for (const older of changelog.slice(1)) details.append(renderLogItem(older));
      changelogPanel.append(details);
    }
  }

  panels.push(
    tablePanel("否決候選", ["候選", "原因"], rejectedRows),
    tablePanel("採用來源", ["作者", "理由"], adoptedRows),
    tablePanel("否決來源", ["作者", "理由"], sourceRejectedRows),
    evidencePanel,
    changelogPanel,
    listPanel("未驗證", build.audit?.unverified, (item) => {
      const row = el("span");
      row.append(el("span", "flag-unknown", "? "), renderRichText(item, state.entityIndex));
      return row;
    }),
  );
  pane.replaceChildren(...panels);
}

async function initDetail() {
  const status = document.getElementById("detail-status");
  const slug = parseBuildSlug(window.location.search);
  // state.pob stays in memory only: never persisted to localStorage/export.
  const state = {
    budget: "all", variant: null, entityIndex: null, prices: null,
    pob: null, clearPob: null, treeData: null,
  };
  let rawBuild = null;
  let meta = {};

  const renderAll = () => {
    if (rawBuild == null) return;
    const build = mergeVariant(rawBuild, state.variant);
    document.title = `${build.title ?? slug} — PoE 2 流派攻略`;
    document.getElementById("rail-title").textContent = build.title ?? "?";
    document.getElementById("rail-meta").textContent =
      [build.class, build.ascendancy, build.league, build.patch,
        build.verified_date ? `查核 ${build.verified_date}` : null]
        .filter(Boolean).join(" · ");
    const links = document.getElementById("rail-links");
    links.replaceChildren();
    for (const [label, href] of [["攻略 ↗", build.links?.guide],
      ["PoB ↗", build.links?.pob], ["poe.ninja ↗", build.links?.poe_ninja_url]]) {
      if (isSafeHttpUrl(href)) links.append(safeLink(href, label));
    }
    if (state.pob != null) {
      state.pob.comparison = comparePobWithBuild(
        state.pob.parsed, build, state.entityIndex);
    }
    const audit = state.pob != null
      ? state.pob.comparison.auditOverride : build.audit ?? {};
    const hud = document.getElementById("hud-metrics");
    hud.replaceChildren();
    const metrics = [
      ["DPS", audit.dps?.value, ""], ["Phys Max Hit", audit.max_hit?.phys, ""],
      ["HP", audit.life, ""],
      ["F Res", audit.res?.fire, "res-fire"], ["C Res", audit.res?.cold, "res-cold"],
      ["L Res", audit.res?.lightning, "res-light"], ["Ch Res", audit.res?.chaos, "res-chaos"],
    ];
    for (const [label, value, className] of metrics) {
      const metric = el("span", "metric");
      metric.append(el("span", "metric-label", label));
      metric.append(el("span", `metric-value ${className}`.trim(),
        formatMetric(value ?? null)));
      hud.append(metric);
    }
    const freshness = computeBuildFreshness(build, meta);
    const banners = document.getElementById("banners");
    banners.replaceChildren();
    if (freshness.isArchived) {
      banners.append(el("div", "banner banner-archived",
        `✗ 封存賽季：此流派屬於 ${build.league ?? "?"}，現行賽季為 ${meta.current_league ?? "?"}。`));
    } else if (freshness.isPatchStale) {
      banners.append(el("div", "banner banner-stale",
        `! 版本未重驗：此流派為 ${build.patch ?? "?"}，現行版本為 ${meta.current_patch ?? "?"}。`));
    }
    const unresolvedCount = (build.contradictions ?? [])
      .filter((item) => item?.status === "unresolved").length;
    if (unresolvedCount > 0) {
      banners.append(el("div", "banner banner-stale",
        `! 存在未解決矛盾（${unresolvedCount} 項）— 請查看「審計」分頁。`));
    }
    renderOverview(build, state);
    renderGear(build, state);
    renderTree(build, state);
    renderAudit(build, state);
  };

  const setBudget = (budget) => {
    state.budget = budget;
    for (const button of document.querySelectorAll("[data-budget]")) {
      const active = button.dataset.budget === budget;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    renderAll();
  };
  for (const button of document.querySelectorAll("[data-budget]")) {
    button.addEventListener("click", () => setBudget(button.dataset.budget));
  }
  const setPane = (paneName) => {
    for (const button of document.querySelectorAll("[data-pane]")) {
      const active = button.dataset.pane === paneName;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    for (const panel of document.querySelectorAll("[data-pane-panel]")) {
      panel.hidden = panel.dataset.panePanel !== paneName;
    }
  };
  for (const button of document.querySelectorAll("[data-pane]")) {
    button.addEventListener("click", () => setPane(button.dataset.pane));
  }
  document.querySelector('[data-pane="overview"]')?.classList.add("active");
  document.getElementById("variant-select").addEventListener("change", (event) => {
    state.variant = event.target.value === "" ? null : event.target.value;
    renderAll();
  });
  wireFontAndProgress(renderAll);

  // PoB2 import modal (in-memory only; raw XML is never persisted)
  const pobModal = document.getElementById("pob-modal");
  const pobInput = document.getElementById("pob-input");
  const pobFile = document.getElementById("pob-file");
  const pobDropzone = document.getElementById("pob-dropzone");
  const pobError = document.getElementById("pob-error");
  const pobImportButton = document.getElementById("pob-import");
  const showPobError = (message) => {
    pobError.textContent = message;
    pobError.hidden = message === "";
  };
  const closePobModal = () => {
    if (pobModal.hidden) return;
    pobModal.hidden = true;
    pobImportButton.focus();
  };
  const openPobModal = () => {
    showPobError("");
    pobModal.hidden = false;
    pobInput.focus();
  };
  const importPobText = async (text) => {
    if (rawBuild == null) {
      showPobError("流派尚未載入，請稍候再試。");
      return;
    }
    try {
      const parsed = parsePobXml(await decodePobCode(text));
      const build = mergeVariant(rawBuild, state.variant);
      state.pob = {
        parsed,
        comparison: comparePobWithBuild(parsed, build, state.entityIndex),
      };
      showPobError("");
      pobModal.hidden = true;
      setPane("overview");
      renderAll();
    } catch (error) {
      showPobError(error.message);
    }
  };
  state.clearPob = () => {
    state.pob = null;
    pobInput.value = "";
    showPobError("");
    renderAll();
  };
  pobImportButton.addEventListener("click", openPobModal);
  document.getElementById("pob-close").addEventListener("click", closePobModal);
  document.getElementById("pob-clear").addEventListener("click", () => {
    state.clearPob();
    pobInput.focus();
  });
  document.getElementById("pob-parse").addEventListener("click",
    () => importPobText(pobInput.value));
  pobModal.addEventListener("click", (event) => {
    if (event.target === pobModal) closePobModal();
  });
  pobFile.addEventListener("change", async () => {
    const file = pobFile.files?.[0];
    pobFile.value = "";
    if (file) await importPobText(await file.text());
  });
  pobDropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    pobDropzone.classList.add("dragover");
  });
  pobDropzone.addEventListener("dragleave", () => {
    pobDropzone.classList.remove("dragover");
  });
  pobDropzone.addEventListener("drop", async (event) => {
    event.preventDefault();
    pobDropzone.classList.remove("dragover");
    const file = event.dataTransfer?.files?.[0];
    if (file) await importPobText(await file.text());
    else if (event.dataTransfer?.getData("text")) {
      await importPobText(event.dataTransfer.getData("text"));
    }
  });

  // Search popover
  const popover = document.getElementById("search-popover");
  const searchInput = document.getElementById("search-input");
  const searchResults = document.getElementById("search-results");
  let catalog = null;
  const closeSearch = () => { popover.hidden = true; };
  const openSearch = () => {
    popover.hidden = false;
    searchInput.focus();
  };
  document.getElementById("search-trigger").addEventListener("click", openSearch);
  document.getElementById("search-close").addEventListener("click", closeSearch);
  popover.addEventListener("click", (event) => {
    if (event.target === popover) closeSearch();
  });
  searchInput.addEventListener("input", () => {
    if (catalog == null) return;
    const query = searchInput.value.trim();
    if (query === "") {
      searchResults.replaceChildren();
      return;
    }
    const search = searchBuildsAndEntities(
      query, catalog.buildsIndex, catalog.entities, catalog.buildEntityMap);
    const nodes = search.builds.map((entry) => {
      const row = el("div", "entity-row");
      const link = el("a", "chip", entry.title ?? entry.slug);
      link.href = `./build.html?slug=${encodeURIComponent(entry.slug ?? "")}`;
      row.append(link, el("span", "muted",
        [entry.class, entry.ascendancy].filter(Boolean).join(" · ")));
      return row;
    });
    nodes.push(...search.entities.map(
      (entity) => entityResultRow(entity, catalog.buildsIndex)));
    searchResults.replaceChildren(...(nodes.length > 0 ? nodes
      : [el("div", "state", "無結果。")]));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeSearch();
      closePobModal();
      return;
    }
    if (!pobModal.hidden) return;
    if (isTypingTarget(event.target)) return;
    if (event.key === "/") {
      event.preventDefault();
      openSearch();
    } else if (event.key === "1") setBudget("budget");
    else if (event.key === "2") setBudget("mid");
    else if (event.key === "3") setBudget("endgame");
  });

  if (slug == null) {
    status.className = "state state-error";
    status.replaceChildren(document.createTextNode("找不到流派（slug 無效或缺失）。"));
    const back = el("a", null, " 返回目錄");
    back.href = "./index.html";
    status.append(back);
    return;
  }
  try {
    catalog = await loadCatalogData();
    meta = catalog.meta;
    state.entityIndex = catalog.entityIndex;
    [state.prices, state.treeData] = await Promise.all([
      fetchJsonOrNull("./data/prices.json"),
      fetchJsonOrNull("./data/tree.json"),
    ]);
    const entry = catalog.buildsIndex.find((item) => item?.slug === slug);
    rawBuild = catalog.fullBuilds.find((build) => build?.slug === slug) ?? null;
    if (entry == null || rawBuild == null) {
      status.className = "state state-error";
      status.replaceChildren(document.createTextNode(`找不到流派：${slug}。`));
      const back = el("a", null, " 返回目錄");
      back.href = "./index.html";
      status.append(back);
      return;
    }
    const variantSelect = document.getElementById("variant-select");
    for (const name of Object.keys(rawBuild.variants ?? {})) {
      const option = el("option", null, name);
      option.value = name;
      variantSelect.append(option);
    }
    recordRecentBuild(slug);
    status.hidden = true;
    renderAll();
  } catch (error) {
    status.className = "state state-error";
    status.textContent = `載入失敗：${error.message}`;
  }
}

if (typeof document !== "undefined") {
  const page = document.body?.dataset?.page;
  if (page === "catalog") initCatalog();
  else if (page === "detail") initDetail();
}
