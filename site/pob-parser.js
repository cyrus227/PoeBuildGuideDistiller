// PoB2 import: decode Export Codes / raw XML and compare against a build
// guide. Zero-build ES module, zero external dependencies: runs identically
// in the browser and in Node (no DOMParser, no node:* imports).
// Imported state is kept in memory by the caller only — never persisted.
// Missing numeric stats stay null (displayed as "?"), never 0.
import { evaluateDefenseGaps, parseEntityTokens } from "./lib/build-model.js";

// ---- Decoding -------------------------------------------------------------

async function inflate(bytes, format) {
  const stream = new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream(format));
  return new Response(stream).text();
}

export async function decodePobCode(input) {
  if (typeof input !== "string" || input.trim() === "") {
    throw new Error("PoB2 匯入內容為空：請貼上 Export Code 或選擇 .xml／.build 檔。");
  }
  const trimmed = input.trim();
  if (trimmed.startsWith("<")) return trimmed;
  const compact = trimmed.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9\-_+/]+={0,2}$/.test(compact)) {
    throw new Error("無法辨識的 PoB2 Export Code：內容不是有效的 base64。");
  }
  const base64 = compact.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  let bytes;
  try {
    const binary = atob(padded);
    bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  } catch {
    throw new Error("無法辨識的 PoB2 Export Code：base64 解碼失敗。");
  }
  if (typeof DecompressionStream === "undefined") {
    throw new Error("此瀏覽器不支援 DecompressionStream，無法解壓 PoB2 Export Code；請改匯入 .xml 檔。");
  }
  let xmlText = null;
  let lastError = null;
  for (const format of ["deflate", "deflate-raw"]) {
    try {
      xmlText = await inflate(bytes, format);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (xmlText == null) {
    throw new Error(`PoB2 Export Code 解壓失敗（deflate／deflate-raw 皆失敗）：${lastError?.message ?? "unknown"}`);
  }
  if (!xmlText.includes("<PathOfBuilding") && !xmlText.includes("<Build")) {
    throw new Error("解壓後的內容不是 PoB2 XML（找不到 <PathOfBuilding>／<Build>）。");
  }
  return xmlText;
}

// ---- Minimal XML parser (browser + Node identical) ------------------------

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return XML_ENTITIES[body] ?? match;
  });
}

function parseAttributes(source) {
  const attrs = {};
  const pattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'/>]+))/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

// Returns { tag, attrs, children, text } where text is the concatenated
// direct text content (entity-decoded, CDATA preserved verbatim).
function parseXmlDocument(xmlText) {
  const root = { tag: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  let index = 0;
  const appendText = (raw, verbatim = false) => {
    if (raw !== "") {
      stack[stack.length - 1].text += verbatim ? raw : decodeEntities(raw);
    }
  };
  while (index < xmlText.length) {
    const open = xmlText.indexOf("<", index);
    if (open === -1) {
      appendText(xmlText.slice(index));
      break;
    }
    appendText(xmlText.slice(index, open));
    if (xmlText.startsWith("<!--", open)) {
      const end = xmlText.indexOf("-->", open + 4);
      if (end === -1) throw new Error("PoB2 XML 解析失敗：註解未結束。");
      index = end + 3;
      continue;
    }
    if (xmlText.startsWith("<![CDATA[", open)) {
      const end = xmlText.indexOf("]]>", open + 9);
      if (end === -1) throw new Error("PoB2 XML 解析失敗：CDATA 未結束。");
      appendText(xmlText.slice(open + 9, end), true);
      index = end + 3;
      continue;
    }
    let close = -1;
    let quote = null;
    for (let scan = open + 1; scan < xmlText.length; scan += 1) {
      const ch = xmlText[scan];
      if (quote != null) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        close = scan;
        break;
      }
    }
    if (close === -1) throw new Error("PoB2 XML 解析失敗：標籤未結束。");
    const inner = xmlText.slice(open + 1, close);
    index = close + 1;
    if (inner.startsWith("?") || inner.startsWith("!")) continue; // prolog/doctype
    if (inner.startsWith("/")) {
      const tag = inner.slice(1).trim();
      if (stack.length <= 1 || stack[stack.length - 1].tag !== tag) {
        throw new Error(`PoB2 XML 解析失敗：結束標籤 </${tag}> 與開始標籤不對應。`);
      }
      stack.pop();
      continue;
    }
    const selfClosing = inner.endsWith("/");
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const spaceAt = body.search(/\s/);
    const tag = (spaceAt === -1 ? body : body.slice(0, spaceAt)).trim();
    if (tag === "") throw new Error("PoB2 XML 解析失敗：空標籤。");
    const node = {
      tag,
      attrs: parseAttributes(spaceAt === -1 ? "" : body.slice(spaceAt)),
      children: [],
      text: "",
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length > 1) {
    throw new Error(`PoB2 XML 解析失敗：標籤 <${stack[stack.length - 1].tag}> 未結束。`);
  }
  return root;
}

function findAll(node, tag, out = []) {
  for (const child of node?.children ?? []) {
    if (child.tag === tag) out.push(child);
    findAll(child, tag, out);
  }
  return out;
}

function findFirst(node, tag) {
  return findAll(node, tag)[0] ?? null;
}

function childElements(node, tag) {
  return (node?.children ?? []).filter((child) => child.tag === tag);
}

function toFiniteNumber(value) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function activeSet(parent, setTag, activeAttr) {
  const sets = childElements(parent, setTag);
  if (sets.length === 0) return null;
  const activeId = parent?.attrs?.[activeAttr];
  return sets.find((set) => activeId != null && set.attrs.id === activeId) ?? sets[0];
}

// ---- PoB extraction -------------------------------------------------------

const STAT_KEYS = {
  Life: "life",
  EnergyShield: "es",
  Spirit: "spirit",
  SpiritUnreserved: "spiritUnreserved",
  FireResist: "fireRes",
  ColdResist: "coldRes",
  LightningResist: "lightningRes",
  ChaosResist: "chaosRes",
  TotalEHP: "ehp",
  PhysicalMaximumHitTaken: "physMaxHit",
  ChaosMaximumHitTaken: "chaosMaxHit",
};

function extractStats(root) {
  const raw = {};
  for (const node of findAll(root, "PlayerStat")) {
    const name = node.attrs.stat;
    if (typeof name === "string" && !(name in raw)) {
      raw[name] = toFiniteNumber(node.attrs.value);
    }
  }
  const stats = {
    life: null, es: null, spirit: null, spiritUnreserved: null,
    fireRes: null, coldRes: null, lightningRes: null, chaosRes: null,
    dps: null, ehp: null, physMaxHit: null, chaosMaxHit: null,
    elementalMaxHit: null,
  };
  for (const [pobName, key] of Object.entries(STAT_KEYS)) {
    stats[key] = raw[pobName] ?? null;
  }
  for (const pobName of ["CombinedDPS", "FullDPS", "TotalDPS"]) {
    if (raw[pobName] != null) { stats.dps = raw[pobName]; break; }
  }
  const elemental = ["FireMaximumHitTaken", "ColdMaximumHitTaken",
    "LightningMaximumHitTaken"]
    .map((name) => raw[name])
    .filter((value) => value != null);
  stats.elementalMaxHit = elemental.length > 0 ? Math.min(...elemental) : null;
  return stats;
}

function extractSkills(root) {
  const skillsNode = findFirst(root, "Skills");
  if (skillsNode == null) return [];
  const set = activeSet(skillsNode, "SkillSet", "activeSkillSet");
  const skillNodes = set != null
    ? childElements(set, "Skill")
    : childElements(skillsNode, "Skill");
  return skillNodes.map((skill) => ({
    slot: skill.attrs.slot ?? null,
    label: skill.attrs.label ?? null,
    enabled: skill.attrs.enabled !== "false",
    gems: childElements(skill, "Gem")
      .filter((gem) => gem.attrs.enabled !== "false")
      .map((gem) => gem.attrs.nameSpec || gem.attrs.skillId || "")
      .filter((name) => name !== ""),
  }));
}

const ITEM_META_PREFIXES = [
  "item level:", "quality:", "sockets:", "rune:", "implicits:", "unique id:",
  "crafted:", "fractured", "corrupted", "mirrored", "split", "unidentified",
  "requires", "levelreq:", "armour:", "evasion:", "energy shield:",
];

function parseItemText(text) {
  const lines = String(text ?? "").split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const rarityIndex = lines.findIndex((line) => /^rarity:/i.test(line));
  if (rarityIndex === -1) {
    return { name: lines[0] ?? null, base: null, rarity: null };
  }
  const rarity = lines[rarityIndex].slice("rarity:".length).trim() || null;
  const name = lines[rarityIndex + 1] ?? null;
  let base = null;
  const candidate = lines[rarityIndex + 2] ?? null;
  if (candidate != null
      && !ITEM_META_PREFIXES.some((prefix) => candidate.toLowerCase().startsWith(prefix))
      && !candidate.includes(":")) {
    base = candidate;
  }
  if (rarity != null && rarity.toUpperCase() === "NORMAL") base = base ?? name;
  if (rarity != null && rarity.toUpperCase() === "MAGIC") base = null;
  return { name, base, rarity };
}

function extractItems(root) {
  const itemsNode = findFirst(root, "Items");
  if (itemsNode == null) return [];
  const byId = new Map();
  for (const item of childElements(itemsNode, "Item")) {
    if (item.attrs.id != null) byId.set(item.attrs.id, item);
  }
  const set = activeSet(itemsNode, "ItemSet", "activeItemSet");
  const slotNodes = set != null
    ? childElements(set, "Slot")
    : childElements(itemsNode, "Slot");
  const items = [];
  for (const slot of slotNodes) {
    const itemId = slot.attrs.itemId;
    if (itemId == null || itemId === "0" || itemId === "") continue;
    const itemNode = byId.get(itemId);
    if (itemNode == null) continue;
    items.push({ slot: slot.attrs.name ?? null, ...parseItemText(itemNode.text) });
  }
  if (items.length === 0 && byId.size > 0) {
    for (const itemNode of byId.values()) {
      items.push({ slot: null, ...parseItemText(itemNode.text) });
    }
  }
  return items;
}

const INFLATION_BOOLEAN_LABELS = {
  usePowerCharges: "假設 Power Charges",
  useFrenzyCharges: "假設 Frenzy Charges",
  useEnduranceCharges: "假設 Endurance Charges",
  conditionShocked: "假設敵人 Shocked",
  conditionEnemyIntimidated: "假設敵人 Intimidated",
  conditionEnemyUnnerved: "假設敵人 Unnerved",
  conditionEnemyCoveredInAsh: "假設敵人 Covered in Ash",
  conditionFullLife: "假設 Full Life",
  conditionLowLife: "假設 Low Life",
  conditionLeeching: "假設 Leeching",
  conditionOnConsecratedGround: "假設 Consecrated Ground",
  buffOnslaught: "假設 Onslaught",
  buffUnholyMight: "假設 Unholy Might",
};

function extractConfig(root) {
  const configNode = findFirst(root, "Config");
  const inputs = {};
  if (configNode != null) {
    const set = activeSet(configNode, "ConfigSet", "activeConfigSet");
    const inputNodes = set != null
      ? childElements(set, "Input")
      : childElements(configNode, "Input");
    for (const input of inputNodes) {
      const name = input.attrs.name;
      if (typeof name !== "string" || name === "") continue;
      if (input.attrs.boolean != null) inputs[name] = input.attrs.boolean === "true";
      else if (input.attrs.number != null) inputs[name] = toFiniteNumber(input.attrs.number);
      else if (input.attrs.string != null) inputs[name] = input.attrs.string;
      else if (input.attrs.value != null) inputs[name] = input.attrs.value;
    }
  }
  const inflatedFlags = [];
  for (const [name, label] of Object.entries(INFLATION_BOOLEAN_LABELS)) {
    if (inputs[name] === true) inflatedFlags.push({ name, label, value: true });
  }
  if (typeof inputs.shockEffect === "number" && inputs.shockEffect > 0) {
    inflatedFlags.push({
      name: "shockEffect",
      label: `Shock Effect ${inputs.shockEffect}%`,
      value: inputs.shockEffect,
    });
  }
  if ("enemyIsBoss" in inputs) {
    const bossValue = String(inputs.enemyIsBoss ?? "").toLowerCase();
    const isBossTier = bossValue.includes("boss")
      || bossValue.includes("pinnacle") || bossValue.includes("uber");
    if (!isBossTier) {
      inflatedFlags.push({
        name: "enemyIsBoss",
        label: "敵人非 Boss（DPS 偏高估）",
        value: inputs.enemyIsBoss,
      });
    }
  }
  return { inputs, inflatedFlags };
}

function extractTreeNodes(root) {
  const treeNode = findFirst(root, "Tree");
  if (treeNode == null) return [];
  const spec = activeSet(treeNode, "Spec", "activeSpec")
    ?? childElements(treeNode, "Spec")[0] ?? null;
  const nodesAttr = spec?.attrs?.nodes;
  if (typeof nodesAttr !== "string") return [];
  return nodesAttr.split(/[,\s]+/)
    .map((part) => Number(part))
    .filter((value) => Number.isInteger(value) && value > 0);
}

export function parsePobXml(xmlText) {
  if (typeof xmlText !== "string" || xmlText.trim() === "") {
    throw new Error("PoB2 XML 內容為空。");
  }
  if (!xmlText.includes("<PathOfBuilding") && !xmlText.includes("<Build")) {
    throw new Error("內容不是 PoB2 XML（找不到 <PathOfBuilding>／<Build>）。");
  }
  const root = parseXmlDocument(xmlText);
  const buildNode = findFirst(root, "Build");
  return {
    className: buildNode?.attrs?.className ?? null,
    ascendancy: buildNode?.attrs?.ascendClassName ?? null,
    level: toFiniteNumber(buildNode?.attrs?.level),
    stats: extractStats(root),
    skills: extractSkills(root),
    items: extractItems(root),
    config: extractConfig(root),
    treeNodes: extractTreeNodes(root),
  };
}

// ---- Comparison against the active build guide ----------------------------

function normalizeName(name) {
  return String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function expectedName(text, entityIndex) {
  const source = typeof text === "string" ? text : "";
  const entitySegment = parseEntityTokens(source, entityIndex)
    .find((segment) => segment.type === "entity");
  if (entitySegment != null) {
    return { name: entitySegment.entity?.name ?? entitySegment.name, generic: false };
  }
  const plain = source.replace(/\[\[[^\]]+\]\]/g, " ").replace(/\s+/g, " ").trim();
  const generic = plain === ""
    || /[^\x00-\x7F]/.test(plain)
    || /\b(rare|magic|normal|any|generic|placeholder)\b/i.test(plain);
  return { name: plain === "" ? null : plain, generic };
}

const SLOT_SYNONYMS = {
  weapon: "weapon", weapon1: "weapon", mainhand: "weapon",
  offhand: "offhand", weapon2: "offhand", shield: "offhand",
  bodyarmour: "body_armour", bodyarmor: "body_armour", chest: "body_armour",
  helmet: "helmet", helm: "helmet",
  gloves: "gloves", boots: "boots", amulet: "amulet", belt: "belt",
  ring: "ring", ring1: "ring1", ring2: "ring2",
  flask: "flask", flask1: "flask1", flask2: "flask2",
  flask3: "flask3", flask4: "flask4", flask5: "flask5",
  charm1: "charm1", charm2: "charm2", charm3: "charm3",
};

function normalizeSlot(slot) {
  const compact = String(slot ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return SLOT_SYNONYMS[compact] ?? compact;
}

function slotsMatch(expectedSlot, actualSlot) {
  const expected = normalizeSlot(expectedSlot);
  const actual = normalizeSlot(actualSlot);
  if (expected === "" || actual === "") return false;
  if (expected === actual) return true;
  if (expected === "ring") return actual === "ring1" || actual === "ring2";
  if (expected === "flask") return /^flask\d$/.test(actual);
  return false;
}

function compareGear(parsedPob, build, entityIndex) {
  const pobItems = Array.isArray(parsedPob?.items) ? parsedPob.items : [];
  return (Array.isArray(build?.gear) ? build.gear : []).map((gear) => {
    const expected = expectedName(gear?.item, entityIndex);
    const candidates = pobItems.filter((item) => slotsMatch(gear?.slot, item?.slot));
    const actual = candidates[0]?.name ?? null;
    let status;
    if (candidates.length === 0 || expected.generic || expected.name == null) {
      status = "unknown";
    } else {
      const needle = normalizeName(expected.name);
      const matched = candidates.some((item) => [item?.name, item?.base]
        .some((value) => {
          const haystack = normalizeName(value);
          return haystack !== "" && needle !== ""
            && (haystack === needle || haystack.includes(needle)
              || needle.includes(haystack));
        }));
      status = matched ? "ok" : "fail";
    }
    return {
      id: gear?.id ?? null,
      slot: gear?.slot ?? null,
      expected: expected.name,
      actual,
      status,
    };
  });
}

function compareSkills(parsedPob, build, entityIndex) {
  const pobSkills = (Array.isArray(parsedPob?.skills) ? parsedPob.skills : [])
    .filter((skill) => skill?.enabled !== false);
  return (Array.isArray(build?.skills) ? build.skills : []).map((skill) => {
    const main = expectedName(skill?.gem, entityIndex);
    const supports = (Array.isArray(skill?.supports) ? skill.supports : [])
      .map((support) => ({
        name: expectedName(support?.gem, entityIndex).name,
        alt: support?.alt != null
          ? expectedName(support.alt, entityIndex).name : null,
      }))
      .filter((support) => support.name != null);
    const expectedNames = [main.name, ...supports.map((support) => support.name)]
      .filter((name) => name != null);
    if (pobSkills.length === 0 || main.name == null || main.generic) {
      return {
        id: skill?.id ?? null, expected: main.name,
        matched: [], missing: expectedNames, status: "unknown",
      };
    }
    const group = pobSkills.find((candidate) => (candidate.gems ?? [])
      .some((gem) => normalizeName(gem) === normalizeName(main.name)));
    if (group == null) {
      return {
        id: skill?.id ?? null, expected: main.name,
        matched: [], missing: expectedNames, status: "fail",
      };
    }
    const groupGems = new Set((group.gems ?? []).map(normalizeName));
    const matched = [main.name];
    const missing = [];
    for (const support of supports) {
      const present = groupGems.has(normalizeName(support.name))
        || (support.alt != null && groupGems.has(normalizeName(support.alt)));
      (present ? matched : missing).push(support.name);
    }
    return {
      id: skill?.id ?? null, expected: main.name, matched, missing,
      status: missing.length === 0 ? "ok" : "fail",
    };
  });
}

export function comparePobWithBuild(parsedPob, build, entityIndex) {
  const stats = parsedPob?.stats ?? {};
  const auditOverride = {
    life: stats.life ?? null,
    es: stats.es ?? null,
    spirit: stats.spirit ?? null,
    spiritUnreserved: stats.spiritUnreserved ?? null,
    res: {
      fire: stats.fireRes ?? null,
      cold: stats.coldRes ?? null,
      lightning: stats.lightningRes ?? null,
      chaos: stats.chaosRes ?? null,
    },
    dps: { value: stats.dps ?? null },
    ehp: { value: stats.ehp ?? null },
    max_hit: {
      phys: stats.physMaxHit ?? null,
      elemental: stats.elementalMaxHit ?? null,
      chaos: stats.chaosMaxHit ?? null,
    },
  };
  const defenseGaps = evaluateDefenseGaps(auditOverride, build?.defense_floor);
  if (stats.spiritUnreserved != null && stats.spiritUnreserved < 0) {
    defenseGaps.push({
      key: "spirit",
      actual: stats.spiritUnreserved,
      target: 0,
      status: "fail",
      displayActual: String(stats.spiritUnreserved),
    });
  }
  return {
    auditOverride,
    defenseGaps,
    gearChecks: compareGear(parsedPob, build, entityIndex),
    skillChecks: compareSkills(parsedPob, build, entityIndex),
    configWarnings: parsedPob?.config?.inflatedFlags ?? [],
  };
}
