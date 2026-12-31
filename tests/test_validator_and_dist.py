"""Validator and _dist assembly tests (stdlib unittest, temp fixtures only).

Run: python -m unittest discover -s tests -v
"""

import datetime
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
TODAY = datetime.date.today().isoformat()


def valid_entities():
    return [
        {"id": "unique:duplicatename", "name": "DuplicateName", "name_zh": None,
         "kind": "unique", "poe2db_slug": "DuplicateName", "icon": None,
         "poe_ninja_name": None, "pob_node_id": None},
        {"id": "base:duplicatename", "name": "DuplicateName", "name_zh": None,
         "kind": "base", "poe2db_slug": "DuplicateNameBase", "icon": None,
         "poe_ninja_name": None, "pob_node_id": None},
    ]


def valid_build():
    return {
        "schema_version": 1,
        "slug": "test-build",
        "title": "Test Build",
        "class": "Huntress",
        "ascendancy": "Spirit Walker",
        "league": "Fate of the Vaal",
        "patch": "0.4.0",
        "verified_date": TODAY,
        "price_snapshot_date": TODAY,
        "evidence": {"grade": "inferred", "links": ["https://example.com/proof"],
                     "note": "fixture"},
        "decision": {
            "scores": {"value": 4, "survival": 4, "feel": 5, "growth": 3},
            "weights": {"value": 25, "survival": 30, "feel": 30, "growth": 15},
            "summary": ["fixture"],
            "rejected": [],
        },
        "links": {"guide": None, "pob": None, "poe_ninja_url": None,
                  "source_file": None, "source_format": None},
        "audit": {
            "config": ["Pinnacle"],
            "dps": {"value": 123456, "source": "manual_pob", "date": TODAY},
            "ehp": {"value": None, "source": None, "date": None},
            "max_hit": {"phys": 2808, "elemental": None, "chaos": None},
            "life": 2181, "es": 0,
            "res": {"fire": 75, "cold": 75, "lightning": 75, "chaos": 71},
            "bottlenecks": [], "unverified": [],
        },
        "defense_floor": {"res_min": 75, "chaos_min": 60, "life_min": 2000},
        "buttons": {"mapping": 2, "boss": 5},
        "skills": [{
            "id": "mid-skill-main", "gem": "[[unique:DuplicateName]]", "role": "main",
            "supports": [], "spirit": 60,
        }],
        "gear": [{
            "id": "mid-gear-weapon", "slot": "weapon", "stage": "mid",
            "item": "[[unique:DuplicateName]]", "mods": ["+3 Attack Skills"],
            "price": {"value": 2, "currency": "divine", "date": TODAY},
            "trade_query": {
                "league": "Fate of the Vaal", "category": "weapon.onehandmace",
                "rarity": "unique",
                "stats": [{"stat_id": "explicit.stat_1234567890", "min": 3, "max": None}],
                "weighted_sum": None, "max_price": None, "generated_date": TODAY,
            },
            "trade_url": None, "trade_filters": None,
        }],
        "tree": {"ascendancy_order": [], "anoint": None, "keystones": [],
                 "pob_tree_url": None, "tree_image": None, "nodes": []},
        "leveling": [{"id": "budget-level-act1", "range": "1-30", "note": "fixture"}],
        "playstyle": {"rotation": [], "avoid_mods": [], "pitfalls": []},
        "source_audit": {"adopted": [], "rejected": []},
        "checklist": [{"id": "mid-check-res", "label": "res", "stage": "mid"}],
        "variants": {"bossing": {"buttons": {"boss": 5}}},
        "changelog": [{"date": TODAY, "note": "fixture"}],
    }


class FixtureCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.data = self.tmp / "data"
        self.schema = self.tmp / "schema"
        (self.data / "builds").mkdir(parents=True)
        shutil.copytree(REPO_ROOT / "schema", self.schema)
        self.write_json(self.data / "meta.json",
                        {"current_league": "Fate of the Vaal", "current_patch": "0.4.0"})
        self.write_json(self.data / "entities.json", valid_entities())
        self.build_path = self.data / "builds" / "fate-of-the-vaal-test-build.json"
        self.write_json(self.build_path, valid_build())

    @staticmethod
    def write_json(path, value):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")

    def run_validator(self):
        return subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "validate_builds.py"),
             "--data-dir", str(self.data), "--schema-dir", str(self.schema)],
            capture_output=True, text=True)

    def mutate_build(self, mutate):
        build = valid_build()
        mutate(build)
        self.write_json(self.build_path, build)
        return self.run_validator()

    def mutate_entities(self, mutate):
        entities = valid_entities()
        mutate(entities)
        self.write_json(self.data / "entities.json", entities)
        return self.run_validator()


class ValidatorTest(FixtureCase):
    def test_valid_fixture_passes_with_warnings_only(self):
        result = self.run_validator()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("WARNING:", result.stdout)  # icon/source_file/poe_ninja_url nulls
        self.assertIn("0 errors", result.stdout)

    def test_unsupported_schema_keyword_fails_fast(self):
        for keyword, node in (("$ref", {"$ref": "#/defs/x"}),
                              ("anyOf", {"anyOf": [{"type": "string"}]})):
            with self.subTest(keyword=keyword):
                schema_path = self.schema / "build.schema.json"
                schema = json.loads(schema_path.read_text(encoding="utf-8"))
                schema["properties"]["title"] = node
                self.write_json(schema_path, schema)
                result = self.run_validator()
                self.assertEqual(result.returncode, 1)
                self.assertIn("unsupported JSON Schema keyword", result.stdout)
                shutil.copy(REPO_ROOT / "schema" / "build.schema.json", schema_path)

    def test_paper_evidence_is_blocking_error(self):
        result = self.mutate_build(lambda b: b["evidence"].update(grade="paper"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("paper", result.stdout)

    def test_empty_evidence_links_is_error(self):
        result = self.mutate_build(lambda b: b["evidence"].update(links=[]))
        self.assertEqual(result.returncode, 1)

    def test_icon_null_warns_but_missing_icon_file_errors(self):
        result = self.mutate_entities(lambda e: e[0].update(icon=None))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn("icon is null", result.stdout)
        result = self.mutate_entities(lambda e: e[0].update(icon="icons/missing.webp"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("icons/missing.webp", result.stdout)

    def test_entity_references(self):
        result = self.mutate_build(
            lambda b: b["skills"][0].update(gem="[[MissingEntity]]"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("dangling", result.stdout)

        result = self.mutate_build(
            lambda b: b["skills"][0].update(gem="[[DuplicateName]]"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("ambiguous", result.stdout)

        result = self.mutate_build(
            lambda b: b["skills"][0].update(gem="[[unique:DuplicateName]]"))
        self.assertEqual(result.returncode, 0, result.stdout)

    def test_source_file_missing_errors_null_warns(self):
        result = self.mutate_build(
            lambda b: b["links"].update(source_file="sources/missing.xml",
                                        source_format="pob_xml"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("sources/missing.xml", result.stdout)

        result = self.mutate_build(lambda b: b["links"].update(source_file=None))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn("source_file is null", result.stdout)

    def test_variant_remove_entry_passes(self):
        def mutate(build):
            build["variants"]["bossing"]["skills"] = [
                {"id": "mid-skill-main", "_remove": True}]
        result = self.mutate_build(mutate)
        self.assertEqual(result.returncode, 0, result.stdout)

    def test_schema_version_must_be_one(self):
        result = self.mutate_build(lambda b: b.update(schema_version=2))
        self.assertEqual(result.returncode, 1)
        self.assertIn("schema_version", result.stdout)

    def test_duplicate_stable_id_is_error(self):
        def mutate(build):
            build["checklist"][0]["id"] = "mid-skill-main"
        result = self.mutate_build(mutate)
        self.assertEqual(result.returncode, 1)
        self.assertIn("duplicate stable id", result.stdout)

    def test_trade_query_requires_valid_stat_id(self):
        def mutate(build):
            build["gear"][0]["trade_query"]["stats"][0]["stat_id"] = "not a stat id"
        result = self.mutate_build(mutate)
        self.assertEqual(result.returncode, 1)
        self.assertIn("stat_id", result.stdout)

    def test_tree_image_missing_file_is_error(self):
        result = self.mutate_build(
            lambda b: b["tree"].update(tree_image="tree/missing.png"))
        self.assertEqual(result.returncode, 1)

    def test_stale_price_snapshot_warns_only(self):
        stale = (datetime.date.today() - datetime.timedelta(days=20)).isoformat()
        result = self.mutate_build(lambda b: b.update(price_snapshot_date=stale))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn("days old", result.stdout)

    def test_missing_meta_is_error(self):
        (self.data / "meta.json").unlink()
        result = self.run_validator()
        self.assertEqual(result.returncode, 1)

    def test_unexpected_build_field_is_error(self):
        result = self.mutate_build(lambda b: b.update(surprise=True))
        self.assertEqual(result.returncode, 1)
        self.assertIn("unexpected field", result.stdout)

    def test_invalid_poe2db_slug_is_error(self):
        result = self.mutate_entities(lambda e: e[0].update(poe2db_slug="bad slug!"))
        self.assertEqual(result.returncode, 1)

    def test_source_file_path_traversal_is_error(self):
        result = self.mutate_build(
            lambda b: b["links"].update(source_file="sources/../../secret.xml",
                                        source_format="pob_xml"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("escapes", result.stdout)

    def test_variant_partial_entry_is_error(self):
        # Variants replace whole entries by id, so non-remove entries
        # must carry every field of the base item.
        def mutate(build):
            build["variants"]["bossing"]["skills"] = [
                {"id": "mid-skill-main", "gem": "[[unique:DuplicateName]]"}]
        result = self.mutate_build(mutate)
        self.assertEqual(result.returncode, 1)

    def test_repo_seed_data_validates(self):
        result = subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "validate_builds.py")],
            capture_output=True, text=True, cwd=self.tmp)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


class BuildDistTest(FixtureCase):
    def run_build_dist(self, *extra):
        self.out = self.tmp / "_dist"
        self.site = self.tmp / "site"
        return subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "build_dist.py"),
             "--out-dir", str(self.out), "--data-dir", str(self.data),
             "--site-dir", str(self.site), *extra],
            capture_output=True, text=True)

    def test_assembles_site_data_index_and_fallback_prices(self):
        site = self.tmp / "site"
        site.mkdir()
        (site / "index.html").write_text("<html></html>\n", encoding="utf-8")
        icons = self.data / "icons"
        icons.mkdir()
        (icons / "x.webp").write_bytes(b"fake")
        result = self.run_build_dist()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.out / "index.html").is_file())
        self.assertTrue((self.out / "data" / "meta.json").is_file())
        self.assertTrue((self.out / "data" / "entities.json").is_file())
        self.assertTrue((self.out / "data" / "icons" / "x.webp").is_file())
        index = json.loads((self.out / "data" / "builds" / "index.json")
                           .read_text(encoding="utf-8"))
        self.assertEqual(len(index), 1)
        entry = index[0]
        self.assertEqual(entry["slug"], "test-build")
        self.assertEqual(entry["title"], "Test Build")
        self.assertEqual(entry["class"], "Huntress")
        self.assertEqual(entry["ascendancy"], "Spirit Walker")
        self.assertEqual(entry["league"], "Fate of the Vaal")
        self.assertEqual(entry["patch"], "0.4.0")
        self.assertEqual(entry["verified_date"], TODAY)
        self.assertEqual(entry["evidence_grade"], "inferred")
        self.assertEqual(entry["scores"]["feel"], 5)
        self.assertEqual(entry["file"], "fate-of-the-vaal-test-build.json")
        prices = json.loads((self.out / "data" / "prices.json").read_text(encoding="utf-8"))
        self.assertEqual(prices, {"fetched_at": None, "league": "Fate of the Vaal",
                                  "items": {}})

    def test_prices_file_copied_and_rerun_is_idempotent(self):
        prices_file = self.tmp / "prices.json"
        self.write_json(prices_file, {"fetched_at": TODAY, "league": "Fate of the Vaal",
                                      "items": {"unique:duplicatename":
                                                {"value": 2, "currency": "divine"}}})
        result = self.run_build_dist("--prices-file", str(prices_file))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        stale = self.out / "stale.txt"
        stale.write_text("old\n", encoding="utf-8")
        result = self.run_build_dist("--prices-file", str(prices_file))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse(stale.exists())
        prices = json.loads((self.out / "data" / "prices.json").read_text(encoding="utf-8"))
        self.assertEqual(prices["items"]["unique:duplicatename"]["value"], 2)

    def test_missing_site_still_assembles_data(self):
        result = self.run_build_dist()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.out / "data" / "builds" / "index.json").is_file())


class P0SchemaAndValidatorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="poebgd-p0-"))
        self.data = self.tmp / "data"
        (self.data / "builds").mkdir(parents=True)
        (self.data / "meta.json").write_text(
            json.dumps({"current_league": "Fate of the Vaal", "current_patch": "0.4.0"}),
            encoding="utf-8",
        )
        (self.data / "entities.json").write_text(
            json.dumps(valid_entities()), encoding="utf-8"
        )

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def _run(self, build):
        (self.data / "builds" / "fate-of-the-vaal-test-build.json").write_text(
            json.dumps(build), encoding="utf-8"
        )
        return subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "validate_builds.py"),
             "--data-dir", str(self.data), "--schema-dir", str(REPO_ROOT / "schema")],
            capture_output=True, text=True, check=False,
        )

    def test_proven_requires_non_derivative_played_or_pob_audit(self):
        build = valid_build()
        build["evidence"]["grade"] = "proven"
        build["evidence"]["verified_against"] = [
            {"type": "creator_claim", "url": "https://example.com/a",
             "date": TODAY, "scope": "guide", "derivative": False},
            {"type": "played", "url": "https://example.com/b",
             "date": TODAY, "scope": "repost", "derivative": True},
        ]
        res = self._run(build)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("non-derivative", res.stdout)

    def test_resolved_contradiction_requires_resolution_and_nullable_scores_pass(self):
        build = valid_build()
        build["decision"]["scores"]["growth"] = None
        build["contradictions"] = [
            {"claim_a": "A", "claim_b": "B", "status": "resolved", "resolution": None}
        ]
        res = self._run(build)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("resolved contradiction", res.stdout)

        build["contradictions"][0]["resolution"] = "Confirmed by patch notes"
        res2 = self._run(build)
        self.assertEqual(res2.returncode, 0, res2.stdout + res2.stderr)

    def test_tree_progression_levels_must_increase(self):
        build = valid_build()
        build["tree"]["progression"] = [
            {"level": 30, "nodes": [1], "note": "a"},
            {"level": 15, "nodes": [1, 2], "note": "b"},
        ]
        res = self._run(build)
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("must be greater than previous", res.stdout)


if __name__ == "__main__":
    unittest.main()
