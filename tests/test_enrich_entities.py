"""Tests for scripts/enrich_entities_from_pob2.py (inline fixtures, no network)."""

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location(
    "enrich_entities_from_pob2", ROOT / "scripts" / "enrich_entities_from_pob2.py")
enrich_mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(enrich_mod)


def entity(entity_id, name, kind, **extra):
    base = {"id": entity_id, "name": name, "name_zh": None, "kind": kind,
            "poe2db_slug": None, "icon": None, "poe_ninja_name": None,
            "pob_node_id": None}
    base.update(extra)
    return base


TREE = {"patch": "test", "license": enrich_mod.LICENSE, "nodes": {
    "11": {"name": "Devastation", "kind": "notable", "x": 0, "y": 0,
           "stats": ["First Devastation line"], "out": []},
    "22": {"name": "Devastation", "kind": "notable", "x": 0, "y": 0,
           "stats": ["Second Devastation line", "20% increased Damage"],
           "out": []},
    "33": {"name": "The Mórrigan's Balance", "kind": "notable", "x": 0, "y": 0,
           "stats": ["Companions gain damage"], "out": []},
    "44": {"name": "Spirit Walker", "kind": "start", "x": 0, "y": 0,
           "stats": [], "out": []},
    "55": {"name": "Vile Mending", "kind": "notable", "x": 0, "y": 0,
           "stats": ["Minions Regenerate 3% of maximum Life per second"],
           "out": []},
}}

GEMS_LUA = """
return {
\t["Metadata/Items/Gems/SkillGemSnipersMark"] = {
\t\tname = "Sniper's Mark",
\t\tgrantedEffectId = "SnipersMarkPlayer",
\t\ttagString = "Mark, Spell, Critical",
\t\tgemType = "Spell",
\t\tTier = 3,
\t\tnaturalMaxLevel = 20,
\t},
\t["Metadata/Items/Gems/SupportGemFeedingFrenzy"] = {
\t\tname = "Feeding Frenzy II",
\t\tgrantedEffectId = "SupportFeedingFrenzyPlayerTwo",
\t\ttagString = "Minion",
\t\tgemType = "Support",
\t\tTier = 4,
\t\tnaturalMaxLevel = 1,
\t},
}
"""

SKILLS_LUA = """
skills["SnipersMarkPlayer"] = {
\tname = "Sniper's Mark",
\tdescription = "Marks a target, making it easier to Critically Hit.",
\tcastTime = 0.5,
\tqualityStats = {
\t\t{ "mark_effect_+%_per_quality", 1, {  } },
\t},
\tlevels = {
\t\t[1] = { levelRequirement = 0, cost = { Mana = 10, }, },
\t\t[20] = { levelRequirement = 90, cost = { Mana = 40, }, },
\t},
\tstatSets = {
\t\t[1] = {
\t\t\tlabel = "Sniper's Mark",
\t\t\tincrementalEffectiveness = 0.055,
\t\t\tconstantStats = {
\t\t\t\t{ "mark_critical_strike_chance_+%", 5 },
\t\t\t},
\t\t\tstats = {
\t\t\t\t"mark_duration_ms",
\t\t\t\t"base_deal_no_damage",
\t\t\t},
\t\t\tlevels = {
\t\t\t\t[1] = { 4000, baseMultiplier = 0.75, statInterpolation = { 1, }, actorLevel = 1, },
\t\t\t\t[20] = { 6000, baseMultiplier = 2.72, statInterpolation = { 1, }, actorLevel = 90, },
\t\t\t},
\t\t},
\t}
}
skills["SupportFeedingFrenzyPlayerTwo"] = {
\tname = "Feeding Frenzy II",
\tdescription = "Supports Skills which create damageable Minions.",
\tsupport = true,
\trequireSkillTypes = { SkillType.CreatesMinion, },
\tlevels = {
\t\t[1] = { levelRequirement = 0, },
\t},
\tstatSets = {
\t\t[1] = {
\t\t\tlabel = "Feeding Frenzy II",
\t\t\tconstantStats = {
\t\t\t\t{ "feeding_frenzy_minion_damage_+%_final", 35 },
\t\t\t},
\t\t\tstats = {
\t\t\t},
\t\t\tlevels = {
\t\t\t\t[1] = { actorLevel = 1, },
\t\t\t},
\t\t},
\t}
}
"""

UNIQUES_LUA = """
return {
[[
Painter's Servant
Torn Gloves
Variant: Pre 0.1.1
Variant: Current
{variant:2}{tags:elemental_damage,fire}Gain (5-10)% of Elemental Damage as Extra Fire Damage
33% of Elemental Damage Converted to Fire Damage
{variant:1}{tags:fire_resistance}+(5-10)% to Fire Resistance
{range:0.5}Adds (1-2) to (3-4) Fire Damage
]],
[[
Goldrim
Felt Cap
{tags:defences}+(30-50) to Evasion Rating
{tags:resistance}+(25-35)% to all Elemental Resistances
]],
}
"""


class SlugTests(unittest.TestCase):
    def test_apostrophes_and_diacritics(self):
        self.assertEqual(enrich_mod.slugify("Sniper's Mark"), "Snipers_Mark")
        self.assertEqual(enrich_mod.slugify("Painter's Servant"),
                         "Painters_Servant")
        self.assertEqual(enrich_mod.slugify("The Mórrigan's Balance"),
                         "The_Morrigans_Balance")
        self.assertEqual(enrich_mod.slugify("Unleash Hell!"), "Unleash_Hell")
        for name in ("Sniper's Mark", "The Mórrigan's Balance", "Unleash Hell!"):
            self.assertRegex(enrich_mod.slugify(name), enrich_mod.SLUG_RE)


class PassiveTests(unittest.TestCase):
    def test_duplicate_notable_names_prefer_pob_node_id(self):
        entities = [entity("notable:devastation", "Devastation", "notable",
                           pob_node_id=22)]
        matched, unmatched = enrich_mod.enrich_passives(entities, TREE)
        self.assertEqual(matched, ["notable:devastation"])
        self.assertEqual(unmatched, [])
        self.assertEqual(entities[0]["detail"]["stats"],
                         ["Second Devastation line", "20% increased Damage"])
        self.assertEqual(entities[0]["poe2db_slug"], "Devastation")

    def test_ascendancy_start_node_and_anoint_notable(self):
        entities = [entity("ascendancy:spirit-walker", "Spirit Walker",
                           "ascendancy"),
                    entity("anoint:vile-mending", "Vile Mending", "anoint",
                           pob_node_id=55),
                    entity("notable:the-morrigans-balance",
                           "The Mórrigan's Balance", "notable")]
        matched, unmatched = enrich_mod.enrich_passives(entities, TREE)
        self.assertEqual(len(matched), 3)
        self.assertEqual(unmatched, [])
        self.assertEqual(entities[0]["pob_node_id"], 44)
        self.assertEqual(entities[0]["detail"]["stats"], [])
        self.assertEqual(entities[1]["detail"]["tags"], ["Anoint"])
        self.assertEqual(entities[2]["pob_node_id"], 33)
        self.assertEqual(entities[2]["poe2db_slug"], "The_Morrigans_Balance")

    def test_unmatched_passive_preserves_detail(self):
        entities = [entity("notable:missing", "Missing Notable", "notable",
                           detail={"tags": [], "summary": "old", "stats": []})]
        matched, unmatched = enrich_mod.enrich_passives(entities, TREE)
        self.assertEqual(matched, [])
        self.assertEqual(unmatched, ["notable:missing"])
        self.assertEqual(entities[0]["detail"]["summary"], "old")


class GemTests(unittest.TestCase):
    def test_gem_and_support_parsing(self):
        gems = enrich_mod.parse_gems_lua(GEMS_LUA)
        skills = enrich_mod.parse_skills_lua(SKILLS_LUA)
        detail = enrich_mod.gem_detail(gems["Sniper's Mark"], skills)
        self.assertEqual(detail["tags"], ["Mark", "Spell", "Critical"])
        self.assertEqual(
            detail["summary"],
            "Marks a target, making it easier to Critically Hit.")
        self.assertIn("Tier: 3", detail["stats"])
        self.assertIn("Cast Time: 0.5", detail["stats"])
        self.assertIn("Mana Cost: 10 (level 1) – 40 (level 20)",
                      detail["stats"])
        self.assertIn("Quality: mark_effect_+%_per_quality = 1",
                      detail["stats"])
        self.assertIn("mark_critical_strike_chance_+% = 5", detail["stats"])
        self.assertIn("mark_duration_ms = 4000 (level 1) – 6000 (level 20)",
                      detail["stats"])
        self.assertIn("base_deal_no_damage", detail["stats"])
        # Named level fields must not leak onto boolean flag stats.
        self.assertFalse(any("base_deal_no_damage =" in line
                             for line in detail["stats"]))
        self.assertFalse(any("0.75" in line or "2.72" in line
                             for line in detail["stats"]))

        support = enrich_mod.gem_detail(gems["Feeding Frenzy II"], skills)
        self.assertIn("Requires Skill Types: CreatesMinion", support["stats"])
        self.assertIn("feeding_frenzy_minion_damage_+%_final = 35",
                      support["stats"])


class UniqueTests(unittest.TestCase):
    def test_variant_and_range_metadata_stripped_ranges_kept(self):
        uniques = enrich_mod.parse_unique_blocks(UNIQUES_LUA, slot="Gloves")
        detail = uniques["Painter's Servant"]
        self.assertEqual(detail["tags"], ["Unique", "Gloves"])
        self.assertEqual(detail["summary"], "Torn Gloves")
        self.assertIn(
            "Gain (5-10)% of Elemental Damage as Extra Fire Damage",
            detail["stats"])
        self.assertIn("Adds (1-2) to (3-4) Fire Damage", detail["stats"])
        self.assertNotIn("+(5-10)% to Fire Resistance", detail["stats"])
        for line in detail["stats"]:
            self.assertNotIn("{", line)
        goldrim = uniques["Goldrim"]
        self.assertIn("+(25-35)% to all Elemental Resistances",
                      goldrim["stats"])


class EnrichFlowTests(unittest.TestCase):
    def _write_fixture(self, root):
        data = root / "src" / "Data"
        (data / "Skills").mkdir(parents=True)
        (data / "Uniques").mkdir(parents=True)
        (data / "Gems.lua").write_text(GEMS_LUA, encoding="utf-8")
        (data / "Skills" / "act.lua").write_text(SKILLS_LUA, encoding="utf-8")
        (data / "Uniques" / "gloves.lua").write_text(UNIQUES_LUA,
                                                     encoding="utf-8")
        return enrich_mod.resolve_data_dir(root)

    def test_full_enrich_and_unmatched_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = self._write_fixture(Path(tmp))
            self.assertIsNotNone(data_dir)
            entities = [
                entity("skill_gem:snipers-mark", "Sniper's Mark", "skill_gem",
                       poe2db_slug="Snipers_Mark"),
                entity("unique:goldrim", "Goldrim", "unique",
                       poe2db_slug="Goldrim"),
                entity("unique:not-yet-upstream", "Not Yet Upstream", "unique",
                       detail={"tags": ["Unique"], "summary": "keep me",
                               "stats": ["old line"]}),
                entity("base:spiked-club", "Spiked Club", "base"),
            ]
            report = enrich_mod.enrich(entities, TREE, data_dir)
            self.assertEqual(sorted(report["matched"]),
                             ["skill_gem:snipers-mark", "unique:goldrim"])
            self.assertEqual(report["unmatched"], ["unique:not-yet-upstream"])
            self.assertEqual(entities[2]["detail"]["summary"], "keep me")
            self.assertNotIn("detail", entities[3])

    def test_no_pob2_dir_skips_gems_and_uniques(self):
        entities = [entity("skill_gem:snipers-mark", "Sniper's Mark",
                           "skill_gem")]
        report = enrich_mod.enrich(entities, TREE, None)
        self.assertEqual(report["skipped"], ["skill_gem:snipers-mark"])
        self.assertNotIn("detail", entities[0])

    def test_cli_dry_run_does_not_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._write_fixture(root)
            tree_path = root / "tree.json"
            entities_path = root / "entities.json"
            tree_path.write_text(json.dumps(TREE), encoding="utf-8")
            original = [entity("notable:devastation", "Devastation",
                               "notable", pob_node_id=11)]
            entities_path.write_text(json.dumps(original), encoding="utf-8")
            code = enrich_mod.main([
                "--tree", str(tree_path), "--entities", str(entities_path),
                "--pob2-dir", str(root), "--dry-run"])
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(entities_path.read_text()), original)


if __name__ == "__main__":
    unittest.main()
