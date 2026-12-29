// Node stdlib tests for the PoB2 import parser/comparison (M3B).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, deflateRawSync } from "node:zlib";

import {
  decodePobCode, parsePobXml, comparePobWithBuild,
} from "../site/pob-parser.js";
import { indexEntities } from "../site/lib/build-model.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(repoRoot, path), "utf8")
  .replaceAll("\r\n", "\n");

// Realistic PoB2 export shape, modeled on a Spirit Walker Zekoa build.
// ChaosResist is deliberately omitted: it must stay null, never 0.
const POB_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="92" className="Huntress" ascendClassName="Spirit Walker" targetVersion="0_4">
    <PlayerStat stat="Life" value="2600"/>
    <PlayerStat stat="EnergyShield" value="120"/>
    <PlayerStat stat="Spirit" value="300"/>
    <PlayerStat stat="SpiritUnreserved" value="-10"/>
    <PlayerStat stat="FireResist" value="60"/>
    <PlayerStat stat="ColdResist" value="75"/>
    <PlayerStat stat="LightningResist" value="80"/>
    <PlayerStat stat="CombinedDPS" value="123456.7"/>
    <PlayerStat stat="TotalEHP" value="45000"/>
    <PlayerStat stat="PhysicalMaximumHitTaken" value="8000"/>
    <PlayerStat stat="FireMaximumHitTaken" value="12000"/>
    <PlayerStat stat="ColdMaximumHitTaken" value="11000"/>
    <PlayerStat stat="LightningMaximumHitTaken" value="13000"/>
    <PlayerStat stat="ChaosMaximumHitTaken" value="9000"/>
  </Build>
  <Skills activeSkillSet="2">
    <SkillSet id="1" title="Leveling">
      <Skill slot="Body Armour" enabled="true">
        <Gem nameSpec="Lightning Arrow" enabled="true"/>
      </Skill>
    </SkillSet>
    <SkillSet id="2" title="Endgame &amp; Bossing">
      <Skill slot="Weapon 1" label="Main" enabled="true">
        <Gem nameSpec="Tame Beast" enabled="true"/>
        <Gem nameSpec="Feeding Frenzy II" enabled="true"/>
        <Gem nameSpec="Hulking Minions" enabled="true"/>
        <Gem nameSpec="Supercritical" enabled="false"/>
      </Skill>
      <Skill slot="Helmet" enabled="false">
        <Gem skillId="Metadata/Items/Gems/SkillGemWolfPack" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: UNIQUE
Trenchtimbre
Shrine Sceptre
Item Level: 82
+2 to Level of all Minion Skills</Item>
    <Item id="2">Rarity: RARE
Doom Song
Shrine Sceptre
Item Level: 80</Item>
    <Item id="3">Rarity: RARE
Gloom Ward
Evasion Body Armour
Item Level: 79</Item>
    <ItemSet id="1" title="Default">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="2"/>
      <Slot name="Body Armour" itemId="3"/>
      <Slot name="Helmet" itemId="0"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1" title="Default">
      <Input name="usePowerCharges" boolean="true"/>
      <Input name="useFrenzyCharges" boolean="false"/>
      <Input name="conditionShocked" boolean="true"/>
      <Input name="shockEffect" number="20"/>
      <Input name="enemyIsBoss" string="None"/>
    </ConfigSet>
  </Config>
  <Tree activeSpec="1">
    <Spec id="1" nodes="12345,6789, 42,bogus,0,-7"/>
    <Spec id="2" nodes="999"/>
  </Tree>
</PathOfBuilding>`;

const encodeCode = (buffer) => buffer.toString("base64url");

test("decodePobCode round-trips zlib (deflate) base64url codes", async () => {
  const code = encodeCode(deflateSync(Buffer.from(POB_XML, "utf8")));
  assert.equal(await decodePobCode(code), POB_XML);
  assert.equal(await decodePobCode(`  ${code}\n`), POB_XML);
});

test("decodePobCode round-trips raw (deflate-raw) base64url codes", async () => {
  const code = encodeCode(deflateRawSync(Buffer.from(POB_XML, "utf8")));
  assert.equal(await decodePobCode(code), POB_XML);
});

test("decodePobCode passes raw XML through", async () => {
  assert.equal(await decodePobCode(`\n${POB_XML}\n`), POB_XML);
});

test("decodePobCode rejects empty, corrupt and non-PoB input", async () => {
  await assert.rejects(() => decodePobCode(""), /為空/);
  await assert.rejects(() => decodePobCode("   "), /為空/);
  await assert.rejects(() => decodePobCode(null), /為空/);
  await assert.rejects(() => decodePobCode(42), /為空/);
  await assert.rejects(() => decodePobCode("!!!not-base64!!!"), /base64/);
  const plainText = encodeCode(deflateSync(Buffer.from("hello world", "utf8")));
  await assert.rejects(() => decodePobCode(plainText), /不是 PoB2 XML/);
  const garbage = encodeCode(Buffer.from("not compressed at all", "utf8"));
  await assert.rejects(() => decodePobCode(garbage), /解壓失敗/);
});

test("parsePobXml extracts Build, PlayerStat, Skills, Items, Config, Tree", () => {
  const parsed = parsePobXml(POB_XML);
  assert.equal(parsed.className, "Huntress");
  assert.equal(parsed.ascendancy, "Spirit Walker");
  assert.equal(parsed.level, 92);
  assert.deepEqual(parsed.stats, {
    life: 2600, es: 120, spirit: 300, spiritUnreserved: -10,
    fireRes: 60, coldRes: 75, lightningRes: 80, chaosRes: null,
    dps: 123456.7, ehp: 45000, physMaxHit: 8000, chaosMaxHit: 9000,
    elementalMaxHit: 11000,
  });
  // Active SkillSet (id=2) wins; disabled gems are excluded, skillId is the
  // fallback when nameSpec is absent.
  assert.deepEqual(parsed.skills, [
    {
      slot: "Weapon 1", label: "Main", enabled: true,
      gems: ["Tame Beast", "Feeding Frenzy II", "Hulking Minions"],
    },
    {
      slot: "Helmet", label: null, enabled: false,
      gems: ["Metadata/Items/Gems/SkillGemWolfPack"],
    },
  ]);
  // Empty Helmet slot (itemId=0) is skipped.
  assert.deepEqual(parsed.items, [
    { slot: "Weapon 1", name: "Trenchtimbre", base: "Shrine Sceptre", rarity: "UNIQUE" },
    { slot: "Weapon 2", name: "Doom Song", base: "Shrine Sceptre", rarity: "RARE" },
    { slot: "Body Armour", name: "Gloom Ward", base: "Evasion Body Armour", rarity: "RARE" },
  ]);
  assert.deepEqual(parsed.config.inputs, {
    usePowerCharges: true, useFrenzyCharges: false,
    conditionShocked: true, shockEffect: 20, enemyIsBoss: "None",
  });
  assert.deepEqual(
    parsed.config.inflatedFlags.map((flag) => flag.name),
    ["usePowerCharges", "conditionShocked", "shockEffect", "enemyIsBoss"]);
  assert.ok(parsed.config.inflatedFlags
    .every((flag) => typeof flag.label === "string" && flag.label !== ""));
  assert.deepEqual(parsed.treeNodes, [12345, 6789, 42]);
});

test("parsePobXml keeps omitted PlayerStat fields null, never 0", () => {
  const parsed = parsePobXml(
    `<PathOfBuilding><Build level="1" className="Witch">`
    + `<PlayerStat stat="Life" value="55"/></Build></PathOfBuilding>`);
  assert.equal(parsed.stats.life, 55);
  for (const key of ["es", "spirit", "spiritUnreserved", "fireRes", "coldRes",
    "lightningRes", "chaosRes", "dps", "ehp", "physMaxHit", "chaosMaxHit",
    "elementalMaxHit"]) {
    assert.equal(parsed.stats[key], null, `${key} must be null`);
  }
  assert.deepEqual(parsed.skills, []);
  assert.deepEqual(parsed.items, []);
  assert.deepEqual(parsed.config, { inputs: {}, inflatedFlags: [] });
  assert.deepEqual(parsed.treeNodes, []);
});

test("parsePobXml DPS falls back CombinedDPS -> FullDPS -> TotalDPS", () => {
  const wrap = (stats) => `<PathOfBuilding><Build>${stats}</Build></PathOfBuilding>`;
  assert.equal(parsePobXml(wrap(
    `<PlayerStat stat="TotalDPS" value="10"/>`)).stats.dps, 10);
  assert.equal(parsePobXml(wrap(
    `<PlayerStat stat="TotalDPS" value="10"/>`
    + `<PlayerStat stat="FullDPS" value="20"/>`)).stats.dps, 20);
});

test("parsePobXml does not flag a boss-tier enemyIsBoss", () => {
  const parsed = parsePobXml(
    `<PathOfBuilding><Build/><Config>`
    + `<Input name="enemyIsBoss" string="Pinnacle Boss"/></Config>`
    + `</PathOfBuilding>`);
  assert.deepEqual(parsed.config.inflatedFlags, []);
});

test("parsePobXml rejects non-PoB and malformed XML", () => {
  assert.throws(() => parsePobXml(""), /為空/);
  assert.throws(() => parsePobXml("<html><body>x</body></html>"), /不是 PoB2 XML/);
  assert.throws(
    () => parsePobXml("<PathOfBuilding><Build></PathOfBuilding>"), /解析失敗/);
});

const BUILD = {
  defense_floor: { res_min: 75, chaos_min: 75, life_min: 2000 },
  gear: [
    { id: "g-weapon", slot: "weapon", item: "[[Trenchtimbre]]（Runeforged）" },
    { id: "g-offhand", slot: "offhand", item: "[[Chainsting]]" },
    { id: "g-body", slot: "body_armour", item: "稀有閃避胸甲" },
    { id: "g-helmet", slot: "helmet", item: "[[Goldrim]]" },
  ],
  skills: [
    {
      id: "s-main", gem: "[[Tame Beast]]",
      supports: [{ gem: "[[Feeding Frenzy II]]" }, { gem: "[[Hulking Minions]]" }],
    },
    {
      id: "s-missing-support", gem: "[[Tame Beast]]",
      supports: [{ gem: "[[Supercritical]]" }],
    },
    { id: "s-absent", gem: "[[Wolf Pack]]", supports: [] },
  ],
};

test("comparePobWithBuild drives defense gaps incl. spirit overflow", () => {
  const comparison = comparePobWithBuild(parsePobXml(POB_XML), BUILD, []);
  const byKey = Object.fromEntries(
    comparison.defenseGaps.map((gap) => [gap.key, gap]));
  assert.equal(byKey.fire.status, "fail"); // 60 < res_min 75
  assert.equal(byKey.fire.actual, 60);
  assert.equal(byKey.life.status, "ok"); // 2600 >= life_min 2000
  assert.equal(byKey.chaos.status, "unknown"); // omitted -> null, never 0
  assert.equal(byKey.chaos.actual, null);
  assert.equal(byKey.chaos.displayActual, "?");
  assert.equal(byKey.spirit.status, "fail"); // spiritUnreserved -10 < 0
  assert.equal(comparison.auditOverride.res.fire, 60);
  assert.equal(comparison.auditOverride.dps.value, 123456.7);
  assert.equal(comparison.auditOverride.max_hit.elemental, 11000);
});

test("comparePobWithBuild gear checks yield ok / fail / unknown", () => {
  const comparison = comparePobWithBuild(parsePobXml(POB_XML), BUILD, []);
  const byId = Object.fromEntries(
    comparison.gearChecks.map((check) => [check.id, check]));
  assert.equal(byId["g-weapon"].status, "ok");
  assert.equal(byId["g-weapon"].actual, "Trenchtimbre");
  assert.equal(byId["g-offhand"].status, "fail");
  assert.equal(byId["g-offhand"].actual, "Doom Song");
  assert.equal(byId["g-body"].status, "unknown"); // generic expected item
  assert.equal(byId["g-helmet"].status, "unknown"); // no item in that slot
});

test("comparePobWithBuild skill checks yield ok / fail / unknown", () => {
  const comparison = comparePobWithBuild(parsePobXml(POB_XML), BUILD, []);
  const byId = Object.fromEntries(
    comparison.skillChecks.map((check) => [check.id, check]));
  assert.equal(byId["s-main"].status, "ok");
  assert.deepEqual(byId["s-main"].missing, []);
  assert.equal(byId["s-missing-support"].status, "fail");
  assert.deepEqual(byId["s-missing-support"].missing, ["Supercritical"]);
  assert.equal(byId["s-absent"].status, "fail");
  const empty = comparePobWithBuild(
    { stats: {}, skills: [], items: [], config: { inflatedFlags: [] } },
    BUILD, []);
  assert.ok(empty.skillChecks.every((check) => check.status === "unknown"));
});

test("comparePobWithBuild surfaces config inflation warnings", () => {
  const comparison = comparePobWithBuild(parsePobXml(POB_XML), BUILD, []);
  assert.deepEqual(
    comparison.configWarnings.map((warning) => warning.name),
    ["usePowerCharges", "conditionShocked", "shockEffect", "enemyIsBoss"]);
});

test("comparePobWithBuild resolves expected names via the entity index", () => {
  const entityIndex = indexEntities([
    { id: "unique:trenchtimbre", name: "Trenchtimbre", kind: "unique" },
  ]);
  const comparison = comparePobWithBuild(
    parsePobXml(POB_XML), BUILD, entityIndex);
  assert.equal(comparison.gearChecks[0].expected, "Trenchtimbre");
  assert.equal(comparison.gearChecks[0].status, "ok");
});

test("static checks: zero deps, no innerHTML, modal wired in HTML/CSS/JS", () => {
  const parser = read("site/pob-parser.js");
  assert.ok(!/from\s+["']node:/.test(parser), "node:* import found");
  assert.ok(!/from\s+["'](fs|path)["']/.test(parser));
  assert.ok(!/https?:\/\//.test(parser), "external URL found");
  assert.ok(!/\.innerHTML\b/.test(parser), "innerHTML must not be used");
  const app = read("site/app.js");
  assert.ok(!/\.innerHTML\b/.test(app), "innerHTML must not be used");
  assert.ok(app.includes("state.pob"));
  assert.ok(app.includes("comparePobWithBuild"));
  const buildHtml = read("site/build.html");
  assert.ok(buildHtml.includes('<button type="button" id="pob-import">PoB2 匯入</button>'));
  assert.ok(!buildHtml.includes("PoB2 匯入 (M3)"));
  assert.ok(buildHtml.includes('id="pob-modal"'));
  assert.ok(buildHtml.includes('accept=".xml,.build,.txt"'));
  assert.ok(buildHtml.includes("解析並對照"));
  assert.ok(buildHtml.includes("清除匯入"));
  assert.ok(buildHtml.includes("關閉（Esc）"));
  assert.ok(!/https?:\/\//.test(buildHtml), "external CDN URL found");
  const css = read("site/styles.css");
  assert.ok(css.includes(".pob-modal"));
  assert.ok(css.includes(".pob-dropzone"));
});
