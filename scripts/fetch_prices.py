"""Fetch poe.ninja PoE 2 economy prices into prices.json (stdlib only).

Queries only the public poe.ninja PoE 2 economy endpoints (exchange and
stash item overviews), only for category types required by priceable
entity kinds present in data/entities.json. Never queries builds or
profiles endpoints.

Output shape (consumed by site/lib/build-model.js resolveGearPrice):
    {"fetched_at": "YYYY-MM-DD" | null, "league": str,
     "items": {entity_id: {"value": number, "currency": str}}}

Safe degradation: if every upstream request fails, an empty result with
fetched_at=null is written and the exit code is still 0, so CI deploys
with the built-in build prices. Missing or malformed local data files
(meta.json / entities.json) exit 1.
"""

import argparse
import datetime
import json
import math
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PRICEABLE_KINDS = frozenset(
    {"unique", "currency", "soul_core", "rune", "lineage_gem"})

# kind -> [(endpoint, poe.ninja category type), ...]
KIND_ENDPOINTS = {
    "currency": [("exchange", "Currency")],
    "soul_core": [("exchange", "SoulCores")],
    "rune": [("exchange", "Runes"), ("exchange", "Idols")],
    "lineage_gem": [("exchange", "LineageSupportGems")],
    "unique": [("stash", "UniqueWeapon"), ("stash", "UniqueArmour"),
               ("stash", "UniqueAccessory"), ("stash", "UniqueFlask"),
               ("stash", "UniqueJewel"), ("stash", "UniqueRelic")],
}

ENDPOINT_URLS = {
    "exchange": "https://poe.ninja/poe2/api/economy/exchange/current/overview",
    "stash": "https://poe.ninja/poe2/api/economy/stash/current/item/overview",
}

DEFAULT_USER_AGENT = "PoeBGD/1.0 (PoE2 static build guide; daily economy sync)"
CURRENCY_RE = re.compile(r"^[a-z][a-z_]*$")
# Denomination rank, only used to compare duplicate prices across
# currencies when no exchange rate is available to convert with.
CURRENCY_RANK = {"chaos": 0, "exalted": 1, "divine": 2}


def _finite_positive(value):
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value) and value > 0)


def _make_price(value, currency, digits):
    """Rounded price dict, or None if it would be invalid to emit."""
    if not _finite_positive(value):
        return None
    if not isinstance(currency, str) or not CURRENCY_RE.match(currency):
        return None
    rounded = round(float(value), digits)
    if not math.isfinite(rounded) or rounded <= 0:
        return None
    return {"value": rounded, "currency": currency}


def _price_sort_key(price, rates=None, primary=None):
    """Deterministic 'lowest price' key.

    With exchange rates, convert to the primary currency
    (rates[c] = units of c per 1 primary). Without rates, compare by
    denomination rank (chaos < exalted < divine), then numeric value;
    within one currency this is a plain numeric comparison.
    """
    currency = price["currency"]
    if primary is not None and currency == primary:
        return (0, price["value"], 0, 0.0)
    if rates and _finite_positive(rates.get(currency)):
        return (0, price["value"] / rates[currency], 0, 0.0)
    return (1, 0.0, CURRENCY_RANK.get(currency, 3), price["value"])


def _keep_lowest(pool, name, price, rates=None, primary=None):
    existing = pool.get(name)
    if existing is None or (_price_sort_key(price, rates, primary)
                            < _price_sort_key(existing, rates, primary)):
        pool[name] = price


def _merge_pool(pool, other, rates=None, primary=None):
    for name, price in other.items():
        _keep_lowest(pool, name, price, rates, primary)
    return pool


def _items_name_map(payload):
    """id -> name from items metadata (top-level or core, list or dict)."""
    core = payload.get("core") if isinstance(payload.get("core"), dict) else {}
    items = payload.get("items", core.get("items"))
    names = {}
    if isinstance(items, list):
        for entry in items:
            if isinstance(entry, dict) and "id" in entry:
                name = entry.get("name")
                if isinstance(name, str) and name.strip():
                    names[entry["id"]] = name
                    names[str(entry["id"])] = name
    elif isinstance(items, dict):
        for key, entry in items.items():
            name = entry.get("name") if isinstance(entry, dict) else entry
            if isinstance(name, str) and name.strip():
                names[key] = name
    return names


def parse_exchange_payload(payload):
    """Exchange overview payload -> {item_name: price}."""
    pool = {}
    if not isinstance(payload, dict):
        return pool
    core = payload.get("core") if isinstance(payload.get("core"), dict) else {}
    primary = core.get("primary")
    primary = primary.lower() if isinstance(primary, str) and primary.strip() \
        else "divine"
    rates = core.get("rates") if isinstance(core.get("rates"), dict) else {}
    exalted_rate = rates.get("exalted")
    names = _items_name_map(payload)
    lines = payload.get("lines")
    if not isinstance(lines, list):
        return pool
    for line in lines:
        if not isinstance(line, dict):
            continue
        name = line.get("name")
        if not (isinstance(name, str) and name.strip()):
            line_id = line.get("id")
            name = names.get(line_id, names.get(str(line_id)))
        if not (isinstance(name, str) and name.strip()):
            continue
        value = line.get("primaryValue")
        if not _finite_positive(value):
            continue
        if primary == "divine" and value < 1 and _finite_positive(exalted_rate):
            price = _make_price(value * exalted_rate, "exalted", 1)
        else:
            price = _make_price(value, primary, 2)
        if price is not None:
            _keep_lowest(pool, name, price, rates, primary)
    return pool


def _stash_price(line):
    divine = line.get("divineValue")
    if _finite_positive(divine) and divine >= 1:
        return _make_price(divine, "divine", 2)
    exalted = line.get("exaltedValue")
    if _finite_positive(exalted):
        return _make_price(exalted, "exalted", 1)
    chaos = line.get("chaosValue")
    if _finite_positive(chaos):
        return _make_price(chaos, "chaos", 1)
    if _finite_positive(divine):
        return _make_price(divine, "divine", 2)
    primary = line.get("primaryValue")
    if _finite_positive(primary):
        return _make_price(primary, "divine", 2)
    return None


def parse_stash_payload(payload):
    """Stash item overview payload -> {item_name: price}."""
    pool = {}
    if not isinstance(payload, dict):
        return pool
    lines = payload.get("lines")
    if not isinstance(lines, list):
        return pool
    rows = [line for line in lines
            if isinstance(line, dict)
            and isinstance(line.get("name"), str) and line["name"].strip()]
    non_relic_names = {
        line["name"] for line in rows
        if not str(line.get("detailsId", "")).endswith("-relic")}
    for line in rows:
        name = line["name"]
        if (str(line.get("detailsId", "")).endswith("-relic")
                and name in non_relic_names):
            continue
        price = _stash_price(line)
        if price is not None:
            _keep_lowest(pool, name, price)
    return pool


def match_entities(entities, pools_by_kind):
    """Match priceable entities against their own kind's price pool.

    Exact case-sensitive match first, then case-insensitive stripped
    fallback. Returns {entity_id: price}.
    """
    items = {}
    normalized = {}
    for entity in entities if isinstance(entities, list) else []:
        if not isinstance(entity, dict):
            continue
        kind = entity.get("kind")
        entity_id = entity.get("id")
        if kind not in PRICEABLE_KINDS:
            continue
        if not (isinstance(entity_id, str) and entity_id.strip()):
            continue
        lookup = entity.get("poe_ninja_name")
        if not (isinstance(lookup, str) and lookup.strip()):
            lookup = entity.get("name")
        if not (isinstance(lookup, str) and lookup.strip()):
            continue
        pool = pools_by_kind.get(kind) or {}
        price = pool.get(lookup)
        if price is None:
            if kind not in normalized:
                index = {}
                for pool_name, pool_price in pool.items():
                    _keep_lowest(index, pool_name.strip().lower(), pool_price)
                normalized[kind] = index
            price = normalized[kind].get(lookup.strip().lower())
        if price is not None:
            items[entity_id] = price
    return items


def planned_requests(entities):
    """Deduplicated [(kind, endpoint, type)] for kinds actually present."""
    present = {entity.get("kind") for entity in entities
               if isinstance(entity, dict)} & PRICEABLE_KINDS
    requests = []
    seen = set()
    for kind in sorted(present):
        for endpoint, category in KIND_ENDPOINTS[kind]:
            if (endpoint, category) not in seen:
                seen.add((endpoint, category))
                requests.append((kind, endpoint, category))
    return requests


def default_fetcher(url, headers, timeout):
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read().decode("utf-8")
    return json.loads(body)


def fetch_prices(entities, league, fetcher=None, timeout=15.0,
                 user_agent=DEFAULT_USER_AGENT, today=None):
    """Fetch and match prices. Returns the output dict.

    fetcher(url, headers, timeout) -> parsed JSON payload; injectable
    so tests never perform real network I/O. Individual request
    failures warn on stderr and degrade; fetched_at is null when no
    request succeeded.
    """
    fetcher = fetcher or default_fetcher
    headers = {"User-Agent": user_agent, "Accept": "application/json"}
    pools_by_kind = {}
    successes = 0
    for kind, endpoint, category in planned_requests(entities):
        query = urllib.parse.urlencode({"league": league, "type": category})
        url = f"{ENDPOINT_URLS[endpoint]}?{query}"
        try:
            payload = fetcher(url, headers, timeout)
            if not isinstance(payload, dict) \
                    or not isinstance(payload.get("lines"), list):
                raise ValueError("unexpected payload shape (no lines list)")
        except Exception as exc:  # network, HTTP, timeout, bad JSON/shape
            print(f"WARNING: price fetch failed for {endpoint} "
                  f"type={category}: {type(exc).__name__}: {exc}",
                  file=sys.stderr)
            continue
        successes += 1
        if endpoint == "exchange":
            parsed = parse_exchange_payload(payload)
        else:
            parsed = parse_stash_payload(payload)
        _merge_pool(pools_by_kind.setdefault(kind, {}), parsed)
    if successes == 0:
        return {"fetched_at": None, "league": league, "items": {}}
    fetched_at = today or datetime.datetime.now(
        datetime.timezone.utc).date().isoformat()
    return {"fetched_at": fetched_at, "league": league,
            "items": match_entities(entities, pools_by_kind)}


def _load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def parse_args(argv=None):
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(
        description="Fetch poe.ninja PoE 2 economy prices (stdlib only).")
    parser.add_argument("--out", type=Path,
                        default=repo_root / "_dist" / "data" / "prices.json")
    parser.add_argument("--data-dir", type=Path, default=repo_root / "data")
    parser.add_argument("--league", default=None,
                        help="override current_league from meta.json")
    parser.add_argument("--timeout", type=float, default=15.0)
    parser.add_argument("--user-agent", default=DEFAULT_USER_AGENT)
    return parser.parse_args(argv)


def main(argv=None, fetcher=None):
    args = parse_args(argv)
    meta_path = args.data_dir / "meta.json"
    entities_path = args.data_dir / "entities.json"
    try:
        meta = _load_json(meta_path)
        entities = _load_json(entities_path)
    except (OSError, ValueError) as exc:
        print(f"ERROR: cannot read local data: {exc}", file=sys.stderr)
        return 1
    if not isinstance(meta, dict) or not isinstance(entities, list):
        print("ERROR: meta.json must be an object and entities.json "
              "must be a list", file=sys.stderr)
        return 1
    league = args.league or meta.get("current_league")
    if not (isinstance(league, str) and league.strip()):
        print("ERROR: no league (--league or meta.json current_league)",
              file=sys.stderr)
        return 1
    result = fetch_prices(entities, league, fetcher=fetcher,
                          timeout=args.timeout, user_agent=args.user_agent)
    try:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(
            json.dumps(result, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8")
    except OSError as exc:
        print(f"ERROR: cannot write {args.out}: {exc}", file=sys.stderr)
        return 1
    print(f"Wrote {args.out}: league={league} "
          f"fetched_at={result['fetched_at']} items={len(result['items'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
