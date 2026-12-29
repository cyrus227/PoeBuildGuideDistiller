"""fetch_prices tests (stdlib unittest, mocked HTTP, zero network).

Run: python -m unittest discover -s tests -p "test_*.py" -v
"""

import importlib.util
import io
import json
import math
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location(
    "fetch_prices", REPO_ROOT / "scripts" / "fetch_prices.py")
fetch_prices = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fetch_prices)

LEAGUE = "Fate of the Vaal"


def entity(entity_id, name, kind, poe_ninja_name=None):
    return {"id": entity_id, "name": name, "kind": kind,
            "poe_ninja_name": poe_ninja_name}


class RecordingFetcher:
    """Injectable fetcher: maps category type -> payload or exception."""

    def __init__(self, by_type):
        self.by_type = by_type
        self.calls = []

    def __call__(self, url, headers, timeout):
        self.calls.append((url, headers, timeout))
        query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        category = query["type"][0]
        result = self.by_type.get(category, {"lines": []})
        if isinstance(result, Exception):
            raise result
        return result

    @property
    def requested_types(self):
        return [urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
                ["type"][0] for url, _, _ in self.calls]


class ExchangeParsingTests(unittest.TestCase):
    def payload(self, items):
        return {
            "core": {"primary": "divine", "rates": {"exalted": 120}},
            "items": items,
            "lines": [
                {"id": "cheap", "primaryValue": 0.25},
                {"id": "pricey", "primaryValue": 2.345},
            ],
        }

    def test_items_as_list_converts_below_one_divine(self):
        pool = fetch_prices.parse_exchange_payload(self.payload([
            {"id": "cheap", "name": "Cheap Orb"},
            {"id": "pricey", "name": "Pricey Orb"},
        ]))
        self.assertEqual(pool["Cheap Orb"],
                         {"value": 30.0, "currency": "exalted"})
        self.assertEqual(pool["Pricey Orb"],
                         {"value": 2.35, "currency": "divine"})

    def test_items_as_dict(self):
        pool = fetch_prices.parse_exchange_payload(self.payload({
            "cheap": {"name": "Cheap Orb"},
            "pricey": {"name": "Pricey Orb"},
        }))
        self.assertEqual(pool["Cheap Orb"],
                         {"value": 30.0, "currency": "exalted"})
        self.assertEqual(pool["Pricey Orb"],
                         {"value": 2.35, "currency": "divine"})

    def test_core_items_and_direct_name_and_primary_default(self):
        pool = fetch_prices.parse_exchange_payload({
            "core": {"items": [{"id": 7, "name": "Core Orb"}]},
            "lines": [
                {"id": 7, "primaryValue": 3},
                {"name": "Direct Orb", "primaryValue": 1.5},
            ],
        })
        self.assertEqual(pool["Core Orb"], {"value": 3.0, "currency": "divine"})
        self.assertEqual(pool["Direct Orb"],
                         {"value": 1.5, "currency": "divine"})

    def test_no_exalted_rate_keeps_divine_and_skips_rounding_to_zero(self):
        pool = fetch_prices.parse_exchange_payload({
            "core": {"primary": "Divine"},
            "lines": [
                {"name": "Half", "primaryValue": 0.5},
                {"name": "Dust", "primaryValue": 0.001},
            ],
        })
        self.assertEqual(pool, {"Half": {"value": 0.5, "currency": "divine"}})

    def test_duplicate_names_keep_lowest_converted_price(self):
        pool = fetch_prices.parse_exchange_payload({
            "core": {"primary": "divine", "rates": {"exalted": 100}},
            "lines": [
                {"name": "Dup", "primaryValue": 2},
                {"name": "Dup", "primaryValue": 0.5},
                {"name": "Dup", "primaryValue": 3},
            ],
        })
        # 0.5 divine -> 50 exalted, cheaper than 2 divine.
        self.assertEqual(pool["Dup"], {"value": 50.0, "currency": "exalted"})


class StashParsingTests(unittest.TestCase):
    def test_divine_and_exalted_precedence(self):
        pool = fetch_prices.parse_stash_payload({"lines": [
            {"name": "Big Unique", "divineValue": 3.5, "exaltedValue": 400},
            {"name": "Small Unique", "divineValue": 0.08, "exaltedValue": 12.0},
        ]})
        self.assertEqual(pool["Big Unique"],
                         {"value": 3.5, "currency": "divine"})
        self.assertEqual(pool["Small Unique"],
                         {"value": 12.0, "currency": "exalted"})

    def test_chaos_then_small_divine_then_primary_fallbacks(self):
        pool = fetch_prices.parse_stash_payload({"lines": [
            {"name": "Chaos Only", "chaosValue": 9.96},
            {"name": "Tiny Divine", "divineValue": 0.08},
            {"name": "Primary Only", "primaryValue": 1.234},
        ]})
        self.assertEqual(pool["Chaos Only"],
                         {"value": 10.0, "currency": "chaos"})
        self.assertEqual(pool["Tiny Divine"],
                         {"value": 0.08, "currency": "divine"})
        self.assertEqual(pool["Primary Only"],
                         {"value": 1.23, "currency": "divine"})

    def test_relic_variant_skipped_only_when_non_relic_exists(self):
        pool = fetch_prices.parse_stash_payload({"lines": [
            {"name": "Goldrim", "detailsId": "goldrim", "exaltedValue": 5},
            {"name": "Goldrim", "detailsId": "goldrim-relic",
             "exaltedValue": 1},
            {"name": "Relic Only", "detailsId": "relic-only-relic",
             "exaltedValue": 2},
        ]})
        self.assertEqual(pool["Goldrim"], {"value": 5.0, "currency": "exalted"})
        self.assertEqual(pool["Relic Only"],
                         {"value": 2.0, "currency": "exalted"})

    def test_duplicate_names_keep_lowest_same_currency(self):
        pool = fetch_prices.parse_stash_payload({"lines": [
            {"name": "Dup", "exaltedValue": 20},
            {"name": "Dup", "exaltedValue": 8},
        ]})
        self.assertEqual(pool["Dup"], {"value": 8.0, "currency": "exalted"})


class MatchingTests(unittest.TestCase):
    def test_poe_ninja_name_overrides_name(self):
        entities = [entity("unique:x", "Display Name", "unique",
                           poe_ninja_name="Ninja Name")]
        pools = {"unique": {"Display Name": {"value": 1.0, "currency": "divine"},
                            "Ninja Name": {"value": 3.5, "currency": "divine"}}}
        self.assertEqual(fetch_prices.match_entities(entities, pools),
                         {"unique:x": {"value": 3.5, "currency": "divine"}})

    def test_case_insensitive_stripped_fallback_exact_wins(self):
        entities = [entity("rune:a", "  Greater Rune ", "rune"),
                    entity("rune:b", "Exact Rune", "rune")]
        pools = {"rune": {"greater rune": {"value": 2.0, "currency": "exalted"},
                          "Exact Rune": {"value": 9.0, "currency": "exalted"},
                          "exact rune": {"value": 1.0, "currency": "exalted"}}}
        items = fetch_prices.match_entities(entities, pools)
        self.assertEqual(items["rune:a"]["value"], 2.0)
        self.assertEqual(items["rune:b"]["value"], 9.0)

    def test_never_cross_matches_kind_and_ignores_non_priceable(self):
        entities = [entity("rune:a", "Shared", "rune"),
                    entity("base:b", "Shared", "base"),
                    entity("skill_gem:c", "Shared", "skill_gem"),
                    entity("keystone:d", "Shared", "keystone")]
        pools = {"unique": {"Shared": {"value": 1.0, "currency": "divine"}}}
        self.assertEqual(fetch_prices.match_entities(entities, pools), {})


class FetchTests(unittest.TestCase):
    def test_only_kinds_present_are_requested(self):
        entities = [entity("unique:a", "A", "unique"),
                    entity("rune:b", "B", "rune"),
                    entity("base:c", "C", "base")]
        fetcher = RecordingFetcher({})
        result = fetch_prices.fetch_prices(
            entities, LEAGUE, fetcher=fetcher, today="2026-12-29")
        requested = fetcher.requested_types
        for absent in ("SoulCores", "Currency", "LineageSupportGems"):
            self.assertNotIn(absent, requested)
        self.assertEqual(sorted(requested), sorted([
            "Runes", "Idols", "UniqueWeapon", "UniqueArmour",
            "UniqueAccessory", "UniqueFlask", "UniqueJewel", "UniqueRelic"]))
        self.assertEqual(result["fetched_at"], "2026-12-29")
        self.assertEqual(result["items"], {})
        # Descriptive UA + JSON accept on every request; league encoded.
        for url, headers, _ in fetcher.calls:
            self.assertEqual(headers["Accept"], "application/json")
            self.assertIn("PoeBGD", headers["User-Agent"])
            self.assertIn("league=Fate+of+the+Vaal", url)
            self.assertNotIn("builds", url)

    def test_partial_failure_still_writes_matched_items(self):
        entities = [entity("unique:a", "Goldrim", "unique"),
                    entity("rune:b", "Primate Idol", "rune")]
        fetcher = RecordingFetcher({
            "UniqueArmour": {"lines": [
                {"name": "Goldrim", "exaltedValue": 5}]},
            "Runes": urllib.error.HTTPError(
                "https://poe.ninja", 404, "Not Found", None, None),
            "Idols": {"core": {"primary": "divine",
                               "rates": {"exalted": 100}},
                      "lines": [{"name": "Primate Idol",
                                 "primaryValue": 0.1}]},
        })
        with redirect_stderr(io.StringIO()):
            result = fetch_prices.fetch_prices(
                entities, LEAGUE, fetcher=fetcher, today="2026-12-29")
        self.assertEqual(result["fetched_at"], "2026-12-29")
        self.assertEqual(result["items"]["unique:a"],
                         {"value": 5.0, "currency": "exalted"})
        self.assertEqual(result["items"]["rune:b"],
                         {"value": 10.0, "currency": "exalted"})

    def test_malformed_rows_and_prices_skipped_without_crashing(self):
        payload = {"core": {"primary": "divine", "rates": {"exalted": 100}},
                   "lines": [
                       {"name": "Zero", "primaryValue": 0},
                       {"name": "Negative", "primaryValue": -1},
                       {"name": "Nan", "primaryValue": math.nan},
                       {"name": "Inf", "primaryValue": math.inf},
                       {"name": "Null", "primaryValue": None},
                       {"name": "Bool", "primaryValue": True},
                       {"name": "Text", "primaryValue": "5"},
                       {"primaryValue": 5},
                       "not-a-row",
                       None,
                       {"name": "Good", "primaryValue": 2},
                   ]}
        pool = fetch_prices.parse_exchange_payload(payload)
        self.assertEqual(pool, {"Good": {"value": 2.0, "currency": "divine"}})
        stash = fetch_prices.parse_stash_payload({"lines": [
            {"name": "", "divineValue": 5},
            {"name": "Zero", "divineValue": 0, "exaltedValue": 0,
             "chaosValue": None, "primaryValue": math.nan},
            {"name": "Good", "exaltedValue": 3},
        ]})
        self.assertEqual(stash,
                         {"Good": {"value": 3.0, "currency": "exalted"}})


class MainTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.data = self.root / "data"
        self.data.mkdir()
        (self.data / "meta.json").write_text(
            json.dumps({"current_league": LEAGUE}), encoding="utf-8")
        (self.data / "entities.json").write_text(json.dumps([
            entity("unique:goldrim", "Goldrim", "unique"),
            entity("base:x", "Base", "base"),
        ]), encoding="utf-8")
        self.out = self.root / "nested" / "prices.json"

    def run_main(self, fetcher, extra=()):
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = fetch_prices.main(
                ["--data-dir", str(self.data), "--out", str(self.out),
                 *extra], fetcher=fetcher)
        return code, stderr.getvalue()

    def test_all_requests_fail_degrades_to_empty_exit_zero(self):
        fetcher = RecordingFetcher({
            category: urllib.error.URLError("offline")
            for _, _, category in fetch_prices.planned_requests(
                [entity("unique:a", "A", "unique")])})
        code, stderr = self.run_main(fetcher)
        self.assertEqual(code, 0)
        self.assertIn("WARNING", stderr)
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8")),
                         {"fetched_at": None, "league": LEAGUE, "items": {}})

    def test_missing_or_malformed_local_data_exits_one(self):
        (self.data / "entities.json").write_text("{bad json", encoding="utf-8")
        code, _ = self.run_main(RecordingFetcher({}))
        self.assertEqual(code, 1)
        (self.data / "meta.json").unlink()
        (self.data / "entities.json").write_text("[]", encoding="utf-8")
        code, _ = self.run_main(RecordingFetcher({}))
        self.assertEqual(code, 1)

    def test_league_override(self):
        fetcher = RecordingFetcher({})
        code, _ = self.run_main(fetcher, extra=["--league", "Standard"])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(self.out.read_text(encoding="utf-8"))
                         ["league"], "Standard")
        self.assertIn("league=Standard", fetcher.calls[0][0])

    def test_output_flows_through_build_dist(self):
        fetcher = RecordingFetcher({"UniqueArmour": {"lines": [
            {"name": "Goldrim", "divineValue": 3.5}]}})
        code, _ = self.run_main(fetcher)
        self.assertEqual(code, 0)
        dist = self.root / "dist"
        proc = subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "build_dist.py"),
             "--out-dir", str(dist), "--data-dir", str(self.data),
             "--site-dir", str(self.root / "no-site"),
             "--prices-file", str(self.out)],
            capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        copied = json.loads(
            (dist / "data" / "prices.json").read_text(encoding="utf-8"))
        self.assertEqual(copied["items"]["unique:goldrim"],
                         {"value": 3.5, "currency": "divine"})
        self.assertRegex(copied["fetched_at"], r"^\d{4}-\d{2}-\d{2}$")


if __name__ == "__main__":
    unittest.main()
