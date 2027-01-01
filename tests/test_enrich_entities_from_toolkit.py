"""Tests for scripts/enrich_entities_from_toolkit.py (synthetic, offline)."""

import importlib.util
import json
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_module(name):
    spec = importlib.util.spec_from_file_location(
        name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


enrich = load_module("enrich_entities_from_toolkit")
validate_builds = load_module("validate_builds")
build_dist = load_module("build_dist")


def entity(entity_id, name, kind, detail="missing"):
    base = {"id": entity_id, "name": name, "name_zh": None, "kind": kind,
            "poe2db_slug": None, "icon": None, "poe_ninja_name": None,
            "pob_node_id": None}
    if detail != "missing":
        base["detail"] = detail
    return base


GEMS = {
    "GalvanicShards": {
        "name": "Galvanic Shards", "kind": "skill", "type": "attack",
        "lineage": False, "tags": ["Attack", "Projectile", "Lightning"],
        "tagsMarkup": ["[Attack]", "[Projectile]", "[Lightning]"],
        "description": "Loads your crossbow with electrified bolts.",
        "descriptionMarkup": "Loads [Lightning] bolts.",
        "tier": 3,
        "weaponRequirement": {"text": "Crossbow"},
        "supportRequirement": None,
    },
    "RapidAttacks": {
        "name": "Rapid Attacks", "kind": "support", "type": "support",
        "lineage": False, "tags": ["Support"], "tagsMarkup": ["[Support]"],
        "description": "Supports attack skills.",
        "descriptionMarkup": "Supports attack skills.",
        "tier": 1, "weaponRequirement": None,
        "supportRequirement": "Attack Skills",
    },
}

SCALING = {
    "GalvanicShards": {
        "levels": [{"castTime": 0.7, "costMultiplier": None}],
        "range": {
            "costs": [{"text": "(4-22) Mana"}],
            "stats": ["1 Bolt loaded per clip"],
            "statsMarkup": ["1 Bolt loaded per clip"],
            "additionalStatSets": [],
        },
        "grantedSkills": [{
            "label": "Projectile", "name": "Galvanic Shards Projectile",
            "description": "Fires a bolt.",
            "range": {
                "costs": [{"text": "(6-35) Mana"}],
                "attackDamage": {"from": 40, "to": 120},
                "stats": ["Converts 60% of Physical damage to Lightning damage"],
                "statsMarkup": ["Converts 60% of Physical damage to [Lightning] damage"],
                "additionalStatSets": [{
                    "label": "Pulse",
                    "attackDamage": {"from": 13, "to": 47},
                    "stats": ["Pulse radius is 1.5 metres"],
                    "statsMarkup": ["Pulse radius is 1.5 metres"],
                }],
            },
            "qualityRange": ["Fires +(0-2) Projectiles"],
        }],
        "qualityRange": ["+(0-10)% increased Lightning Damage"],
    },
    "RapidAttacks": {
        "levels": [{
            "costMultiplier": 110,
            "stats": [{"text": "Supported Skills have 15% increased Attack Speed"}],
        }],
    },
}

ITEMS = {
    "AgainstTheDarkness": {
        "rarity": "unique", "name": "Against the Darkness",
        "category": "Jewel", "gearCategory": "Time-Lost Jewel", "limit": 1,
        "implicits": ["Passives in Radius also grant bonuses"],
        "flavourText": ["Darkness is not the absence of light."],
    },
    "ExistingUnique": {
        "rarity": "unique", "name": "Existing Unique",
        "category": "Ring", "gearCategory": None, "limit": None,
        "implicits": [], "flavourText": ["Toolkit flavour must not win."],
    },
}

TOOLTIPS = {"keywords": {
    "Lightning": {"term": "Lightning",
                  "definition": "[Lightning] damage from [Hit|Hits] can [Shock]."},
    "Hit": {"term": "Hit", "definition": "A [Hit] is not damage over time."},
    "Shock": {"term": "Shock", "definition": "Increases damage taken."},
    "Unreferenced": {"term": "Zzunreferenced",
                     "definition": "Never mentioned anywhere."},
}}


class EnrichCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.toolkit = self.tmp / "toolkit"
        self.write(self.toolkit / "gems" / "gems.json", GEMS)
        self.write(self.toolkit / "gems" / "gem_scaling.json", SCALING)
        self.write(self.toolkit / "items" / "items.json", ITEMS)
        self.write(self.toolkit / "tooltip" / "tooltips.json", TOOLTIPS)
        self.entities_path = self.tmp / "data" / "entities.json"
        self.builds_dir = self.tmp / "data" / "builds"
        self.builds_dir.mkdir(parents=True)
        self.keywords_path = self.tmp / "data" / "keywords.json"

    @staticmethod
    def write(path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")

    def run_enrich(self, entities, **kwargs):
        self.write(self.entities_path, entities)
        code = enrich.run(self.toolkit, self.entities_path, self.builds_dir,
                          self.keywords_path, kwargs.get("dry_run", False))
        self.assertEqual(code, 0)
        return json.loads(self.entities_path.read_text(encoding="utf-8"))


class GemTest(EnrichCase):
    def test_active_gem_granted_skills_and_additional_sets(self):
        entities = [entity("skill_gem:galvanic-shards", "Galvanic Shards",
                           "skill_gem",
                           {"tags": [], "summary": "",
                            "stats": ["base_damage_+%"]})]
        result = self.run_enrich(entities)
        detail = result[0]["detail"]
        self.assertEqual(detail["tags"], ["Attack", "Projectile", "Lightning"])
        self.assertEqual(detail["summary"],
                         "Loads your crossbow with electrified bolts.")
        stats = detail["stats"]
        for expected in (
                "Tier: 3", "Weapon: Crossbow", "Cast Time: 0.7s",
                "Cost: (4-22) Mana", "1 Bolt loaded per clip",
                "[Projectile] Cost: (6-35) Mana",
                "[Projectile] Attack Damage: 40\u2013120%",
                "[Projectile] Converts 60% of Physical damage to Lightning damage",
                "[Projectile] [Pulse] Attack Damage: 13\u201347%",
                "[Projectile] [Pulse] Pulse radius is 1.5 metres",
                "[Projectile] Quality (0\u201320%): Fires +(0-2) Projectiles",
                "Quality (0\u201320%): +(0-10)% increased Lightning Damage"):
            self.assertIn(expected, stats)
        self.assertFalse(any("=" in line for line in stats), stats)
        self.assertNotIn("base_damage_+%", stats)

    def test_support_gem_without_range_falls_back_to_level_stats(self):
        entities = [entity("support_gem:rapid-attacks", "Rapid Attacks",
                           "support_gem")]
        result = self.run_enrich(entities)
        stats = result[0]["detail"]["stats"]
        self.assertIn("Supported Skills have 15% increased Attack Speed", stats)
        self.assertIn("Support Requirement: Attack Skills", stats)
        self.assertIn("Cost Multiplier: 110%", stats)

    def test_passive_untouched(self):
        passive = entity("notable:devastation", "Devastation", "notable",
                         {"tags": [], "summary": "Keep me",
                          "stats": ["Keep this line"]})
        result = self.run_enrich([passive])
        self.assertEqual(result[0]["detail"]["summary"], "Keep me")
        self.assertEqual(result[0]["detail"]["stats"], ["Keep this line"])


class UniqueTest(EnrichCase):
    def test_preservation_vs_empty_unique(self):
        existing = entity("unique:existing-unique", "Existing Unique", "unique",
                          {"tags": ["Ring"], "summary": "PoB2 summary",
                           "stats": ["+10 to maximum Life"]})
        empty = entity("unique:against-the-darkness", "Against the Darkness",
                       "unique", None)
        result = self.run_enrich([existing, empty])
        self.assertEqual(result[0]["detail"]["summary"], "PoB2 summary")
        self.assertEqual(result[0]["detail"]["stats"],
                         ["+10 to maximum Life"])
        filled = result[1]["detail"]
        self.assertEqual(filled["tags"], ["Time-Lost Jewel"])
        self.assertEqual(filled["summary"],
                         "Darkness is not the absence of light.")
        self.assertIn("Category: Jewel", filled["stats"])
        self.assertIn("Limited to: 1", filled["stats"])
        self.assertIn("Passives in Radius also grant bonuses", filled["stats"])


class KeywordTest(EnrichCase):
    def test_markup_stripping_and_filtering(self):
        self.assertEqual(
            enrich.strip_markup("[Lightning] damage from [Hit|Hits]"),
            "Lightning damage from Hits")
        entities = [entity("skill_gem:galvanic-shards", "Galvanic Shards",
                           "skill_gem")]
        self.run_enrich(entities)
        keywords = json.loads(self.keywords_path.read_text(encoding="utf-8"))
        ids = [k["id"] for k in keywords]
        self.assertEqual(ids, sorted(ids))
        self.assertIn("lightning", ids)
        self.assertNotIn("unreferenced", ids)
        lightning = next(k for k in keywords if k["id"] == "lightning")
        self.assertEqual(lightning["definition"],
                         "Lightning damage from Hits can Shock.")

    def test_term_mentioned_in_build_is_selected(self):
        self.write(self.builds_dir / "build.json",
                   {"notes": ["Shock chance matters here"]})
        entities = [entity("notable:devastation", "Devastation", "notable")]
        self.run_enrich(entities)
        keywords = json.loads(self.keywords_path.read_text(encoding="utf-8"))
        self.assertEqual([k["id"] for k in keywords], ["shock"])

    def test_missing_tooltips_errors_unless_no_keywords(self):
        (self.toolkit / "tooltip" / "tooltips.json").unlink()
        self.write(self.entities_path, [])
        with self.assertRaises(ValueError):
            enrich.run(self.toolkit, self.entities_path, self.builds_dir,
                       self.keywords_path, False)
        self.assertEqual(
            enrich.run(self.toolkit, self.entities_path, self.builds_dir,
                       None, False), 0)

    def test_dry_run_writes_nothing(self):
        entities = [entity("skill_gem:galvanic-shards", "Galvanic Shards",
                           "skill_gem")]
        self.write(self.entities_path, entities)
        before = self.entities_path.read_text(encoding="utf-8")
        code = enrich.run(self.toolkit, self.entities_path, self.builds_dir,
                          self.keywords_path, True)
        self.assertEqual(code, 0)
        self.assertEqual(self.entities_path.read_text(encoding="utf-8"), before)
        self.assertFalse(self.keywords_path.exists())


class ValidatorDistTest(EnrichCase):
    def setUp(self):
        super().setUp()
        self.data = self.tmp / "data"
        self.schema = self.tmp / "schema"
        shutil.copytree(ROOT / "schema", self.schema)
        self.write(self.data / "meta.json",
                   {"current_league": "Test", "current_patch": "0.0.0"})
        self.write(self.data / "entities.json", [])

    def test_valid_keywords_pass_and_dist_copies_them(self):
        keywords = [{"id": "shock", "term": "Shock",
                     "definition": "Increases damage taken."}]
        self.write(self.data / "keywords.json", keywords)
        self.assertEqual(validate_builds.run(self.data, self.schema), 0)
        out = self.tmp / "_dist"
        self.assertEqual(
            build_dist.assemble(out, self.data, self.tmp / "site", None), 0)
        copied = json.loads(
            (out / "data" / "keywords.json").read_text(encoding="utf-8"))
        self.assertEqual(copied, keywords)

    def test_missing_keywords_passes_cleanly(self):
        self.assertEqual(validate_builds.run(self.data, self.schema), 0)

    def test_duplicate_keyword_id_rejected(self):
        entry = {"id": "shock", "term": "Shock", "definition": "Def."}
        self.write(self.data / "keywords.json", [entry, dict(entry)])
        self.assertEqual(validate_builds.run(self.data, self.schema), 1)

    def test_missing_definition_rejected(self):
        self.write(self.data / "keywords.json",
                   [{"id": "shock", "term": "Shock"}])
        self.assertEqual(validate_builds.run(self.data, self.schema), 1)

    def test_keywords_schema_uses_only_supported_keywords(self):
        schema = json.loads(
            (ROOT / "schema" / "keywords.schema.json").read_text(
                encoding="utf-8"))
        # Raises SchemaError on any unsupported keyword.
        validate_builds.check_schema_keywords(schema, "keywords")


if __name__ == "__main__":
    unittest.main()
