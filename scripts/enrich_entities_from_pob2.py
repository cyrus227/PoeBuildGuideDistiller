#!/usr/bin/env python3
"""Enrich data/entities.json with full, verbatim original game details.

Sources (no scraping, no paraphrasing, no invented numbers):
  * Passives (notable / keystone / ascendancy / anoint): the local
    data/tree.json distilled from MIT (PathOfBuildingCommunity/PathOfBuilding-PoE2).
  * Gems and uniques: a local checkout of the MIT-licensed
    PathOfBuildingCommunity/PathOfBuilding-PoE2 data files
    (src/Data/Gems.lua, src/Data/Skills/*.lua, src/Data/Uniques/**/*.lua),
    supplied with --pob2-dir.

Detail text is copied verbatim from those sources: passive stat lines,
gem descriptions / tags / cast time / costs / quality and stat-set lines,
and unique base types plus implicit/explicit mod lines (current
variant/version only, internal {variant:...}/{tags:...} metadata stripped,
numeric ranges such as (10-20)% preserved).

Entities that cannot be found upstream keep their existing detail and are
reported as unmatched; nothing is fabricated for them. Python 3 stdlib only.
"""

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

LICENSE = "MIT (PathOfBuildingCommunity/PathOfBuilding-PoE2)"

PASSIVE_KINDS = ("notable", "keystone", "ascendancy", "anoint")
GEM_KINDS = ("skill_gem", "support_gem", "lineage_gem")
# Entity kind -> acceptable tree.json node kinds, best first.
PASSIVE_NODE_KINDS = {
    "notable": ("notable",),
    "keystone": ("keystone",),
    "ascendancy": ("ascendancy", "start"),
    "anoint": ("notable", "keystone"),
}
PASSIVE_TAGS = {
    "notable": "Notable",
    "keystone": "Keystone",
    "ascendancy": "Ascendancy",
    "anoint": "Anoint",
}
SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_'%()-]*$")


def slugify(name):
    """Derive a poe2db slug: Name_With_Underscores, no apostrophes/accents."""
    text = unicodedata.normalize("NFKD", str(name))
    text = text.encode("ascii", "ignore").decode("ascii")
    text = text.replace("'", "").replace("’", "")
    text = re.sub(r"[^A-Za-z0-9%()\-]+", "_", text).strip("_-")
    return text


def format_number(value):
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, int):
        return str(value)
    number = float(value)
    if number.is_integer():
        return str(int(number))
    return f"{number:.6g}"


# ---------------------------------------------------------------- Lua parsing

def _scan_balanced(text, start):
    """Return (inner_text, end_index) for the {...} block opening at start."""
    depth = 0
    i = start
    while i < len(text):
        ch = text[i]
        if text.startswith("--[[", i):
            end = text.find("]]", i + 4)
            i = len(text) if end < 0 else end + 2
            continue
        if text.startswith("--", i):
            end = text.find("\n", i)
            i = len(text) if end < 0 else end
            continue
        if text.startswith("[[", i):
            end = text.find("]]", i + 2)
            i = len(text) if end < 0 else end + 2
            continue
        if ch in "\"'":
            i += 1
            while i < len(text) and text[i] != ch:
                i += 2 if text[i] == "\\" else 1
            i += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start + 1:i], i + 1
        i += 1
    return text[start + 1:], len(text)


def _top_level_fields(block):
    """Map depth-1 `key = value` pairs of a Lua table body to raw values."""
    fields = {}
    i = 0
    depth = 0
    while i < len(block):
        ch = block[i]
        if block.startswith("--[[", i):
            end = block.find("]]", i + 4)
            i = len(block) if end < 0 else end + 2
            continue
        if block.startswith("--", i):
            end = block.find("\n", i)
            i = len(block) if end < 0 else end
            continue
        if block.startswith("[[", i):
            end = block.find("]]", i + 2)
            i = len(block) if end < 0 else end + 2
            continue
        if ch in "\"'":
            i += 1
            while i < len(block) and block[i] != ch:
                i += 2 if block[i] == "\\" else 1
            i += 1
            continue
        if ch == "{":
            depth += 1
            i += 1
            continue
        if ch == "}":
            depth -= 1
            i += 1
            continue
        if depth == 0 and (ch.isalpha() or ch == "_"):
            match = re.match(r"([A-Za-z_]\w*)\s*=\s*", block[i:])
            if match:
                key = match.group(1)
                value_start = i + match.end()
                if value_start < len(block) and block[value_start] == "{":
                    inner, end = _scan_balanced(block, value_start)
                    fields[key] = "{" + inner + "}"
                    i = end
                else:
                    end = value_start
                    while end < len(block) and block[end] not in ",\n":
                        if block[end] in "\"'":
                            quote = block[end]
                            end += 1
                            while end < len(block) and block[end] != quote:
                                end += 2 if block[end] == "\\" else 1
                        end += 1
                    fields[key] = block[value_start:end].strip()
                    i = end
                continue
        i += 1
    return fields


def _lua_string(raw):
    if raw is None:
        return None
    raw = raw.strip().rstrip(",")
    if len(raw) >= 2 and raw[0] == '"' and raw[-1] == '"':
        body = raw[1:-1]
        return (body.replace('\\"', '"').replace("\\'", "'")
                .replace("\\n", "\n").replace("\\t", "\t")
                .replace("\\\\", "\\"))
    return None


def _lua_number(raw):
    if raw is None:
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        pass
    try:
        return float(raw)
    except (TypeError, ValueError):
        return None


def _string_list(block):
    return [_lua_string('"' + item + '"')
            for item in re.findall(r'"((?:[^"\\]|\\.)*)"', block or "")]


def _stat_value_pairs(block):
    """Parse { "stat_id", value, {...} } entries from a Lua table body."""
    pairs = []
    if not block:
        return pairs
    inner = block[1:-1] if block.startswith("{") else block
    for match in re.finditer(
            r'\{\s*"((?:[^"\\]|\\.)*)"\s*,\s*(-?\d+(?:\.\d+)?)', inner):
        pairs.append((_lua_string('"' + match.group(1) + '"'),
                      _lua_number(match.group(2))))
    return pairs


def _indexed_entries(block):
    """Parse depth-1 [n] = { ... } entries; return {n: inner_body}."""
    entries = {}
    if not block:
        return entries
    inner = block[1:-1] if block.startswith("{") else block
    i = 0
    depth = 0
    while i < len(inner):
        ch = inner[i]
        if inner.startswith("--", i):
            end = inner.find("\n", i)
            i = len(inner) if end < 0 else end
            continue
        if inner.startswith("[[", i):
            end = inner.find("]]", i + 2)
            i = len(inner) if end < 0 else end + 2
            continue
        if ch in "\"'":
            i += 1
            while i < len(inner) and inner[i] != ch:
                i += 2 if inner[i] == "\\" else 1
            i += 1
            continue
        if depth == 0 and ch == "[":
            match = re.match(r"\[(\d+)\]\s*=\s*\{", inner[i:])
            if match:
                body, end = _scan_balanced(inner, i + match.end() - 1)
                entries[int(match.group(1))] = body
                i = end
                continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        i += 1
    return entries


# ------------------------------------------------------------------- passives

def enrich_passives(entities, tree):
    nodes = tree.get("nodes") or {}
    by_name = {}
    for node_id, node in nodes.items():
        if isinstance(node, dict) and node.get("name"):
            by_name.setdefault(node["name"], []).append((str(node_id), node))
    matched, unmatched = [], []
    for entity in entities:
        if entity.get("kind") not in PASSIVE_KINDS:
            continue
        node = None
        node_id = entity.get("pob_node_id")
        if node_id is not None and str(node_id) in nodes:
            candidate = nodes[str(node_id)]
            if candidate.get("name") == entity.get("name"):
                node = candidate
        if node is None:
            wanted = PASSIVE_NODE_KINDS[entity["kind"]]
            candidates = [(nid, n) for nid, n in by_name.get(entity.get("name"), [])
                          if n.get("kind") in wanted]
            candidates.sort(key=lambda item: wanted.index(item[1]["kind"]))
            if candidates:
                node_id, node = candidates[0]
                node_id = int(node_id)
        if node is None:
            unmatched.append(entity["id"])
            continue
        if entity.get("pob_node_id") is None:
            entity["pob_node_id"] = int(node_id)
        if not entity.get("poe2db_slug"):
            slug = slugify(entity["name"])
            if SLUG_RE.match(slug):
                entity["poe2db_slug"] = slug
        entity["detail"] = {
            "tags": [PASSIVE_TAGS[entity["kind"]]],
            "summary": "",
            "stats": [line for line in node.get("stats") or []
                      if isinstance(line, str)],
        }
        matched.append(entity["id"])
    return matched, unmatched


# ----------------------------------------------------------------------- gems

def parse_gems_lua(text):
    """name -> gem record from Gems.lua (prefer a Tier > 0 duplicate)."""
    gems = {}
    for match in re.finditer(r'\["([^"]+)"\]\s*=\s*\{', text):
        body, _ = _scan_balanced(text, match.end() - 1)
        fields = _top_level_fields(body)
        name = _lua_string(fields.get("name"))
        if not name:
            continue
        record = {
            "name": name,
            "grantedEffectId": _lua_string(fields.get("grantedEffectId")),
            "additionalStatSets": list(dict.fromkeys(
                _lua_string(fields.get(key))
                for key in (f"additionalGrantedEffectId{n}" for n in range(1, 6))
                if _lua_string(fields.get(key)))) + list(dict.fromkeys(
                _lua_string(fields.get(key))
                for key in (f"additionalStatSet{n}" for n in range(1, 6))
                if _lua_string(fields.get(key)))),
            "tagString": _lua_string(fields.get("tagString")) or "",
            "gemType": _lua_string(fields.get("gemType")) or "",
            "weaponRequirements": _lua_string(fields.get("weaponRequirements")),
            "tier": _lua_number(fields.get("Tier")),
            "naturalMaxLevel": _lua_number(fields.get("naturalMaxLevel")),
        }
        current = gems.get(name)
        if current is None or ((record["tier"] or 0) > 0
                               and not (current["tier"] or 0)):
            gems[name] = record
    return gems


def parse_skills_lua(text):
    """skill id -> raw table body from a Skills/*.lua file."""
    skills = {}
    for match in re.finditer(r'skills\["([^"]+)"\]\s*=\s*\{', text):
        body, _ = _scan_balanced(text, match.end() - 1)
        skills[match.group(1)] = body
    return skills


def _level_lines(fields, natural_max_level):
    lines = []
    levels = _indexed_entries(fields.get("levels"))
    if not levels:
        return lines
    top = natural_max_level if natural_max_level in levels else max(levels)
    first, last = min(levels), top
    parsed = {}
    for level in (first, last):
        entry = _top_level_fields(levels[level])
        costs = {}
        if entry.get("cost"):
            cost_fields = _top_level_fields(entry["cost"][1:-1])
            costs = {key: _lua_number(value)
                     for key, value in cost_fields.items()}
        parsed[level] = (_lua_number(entry.get("levelRequirement")), costs)
    req_first, req_last = parsed[first][0], parsed[last][0]
    if req_first is not None and last != first:
        lines.append(f"Level Requirement: {format_number(req_first)}"
                     f" (level {first}) – {format_number(req_last)}"
                     f" (level {last})")
    for resource in parsed[first][1]:
        low = parsed[first][1].get(resource)
        high = parsed[last][1].get(resource)
        if low is None:
            continue
        if last == first or high is None or high == low:
            lines.append(f"{resource} Cost: {format_number(low)}")
        else:
            lines.append(f"{resource} Cost: {format_number(low)}"
                         f" (level {first}) – {format_number(high)}"
                         f" (level {last})")
    return lines


def _positional_numbers(body):
    """Top-level unnamed numeric items of a Lua table body, in order.

    Named fields (baseMultiplier = 0.75, actorLevel = 1, ...) and nested
    tables (statInterpolation = { 1, }) are not positional stat values and
    must not shift onto the stat id list.
    """
    values = []
    depth = 0
    item_start = 0
    i = 0
    items = []
    while i < len(body):
        ch = body[i]
        if body.startswith("--", i):
            end = body.find("\n", i)
            i = len(body) if end < 0 else end
            continue
        if ch in "\"'":
            i += 1
            while i < len(body) and body[i] != ch:
                i += 2 if body[i] == "\\" else 1
            i += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == "," and depth == 0:
            items.append(body[item_start:i])
            item_start = i + 1
        i += 1
    items.append(body[item_start:])
    for item in items:
        item = item.strip()
        if re.fullmatch(r"-?\d+(?:\.\d+)?", item):
            values.append(_lua_number(item))
    return values


def _stat_set_lines(fields, natural_max_level, prefix):
    lines = []
    for _, body in sorted(_indexed_entries(fields.get("statSets")).items()):
        entry = _top_level_fields(body)
        label = _lua_string(entry.get("label"))
        head = f"{label}: " if prefix and label else ""
        effectiveness = _lua_number(entry.get("incrementalEffectiveness"))
        if effectiveness is not None:
            lines.append(f"{head}Effectiveness: {format_number(effectiveness)}")
        for stat_id, value in _stat_value_pairs(entry.get("constantStats")):
            lines.append(f"{head}{stat_id} = {format_number(value)}")
        stat_ids = _string_list(entry.get("stats"))
        level_values = {}
        for level, level_body in _indexed_entries(entry.get("levels")).items():
            level_values[level] = _positional_numbers(level_body)
        if stat_ids and level_values:
            top = (natural_max_level if natural_max_level in level_values
                   else max(level_values))
            first = min(level_values)
            for index, stat_id in enumerate(stat_ids):
                low = (level_values[first][index]
                       if index < len(level_values[first]) else None)
                high = (level_values[top][index]
                        if index < len(level_values[top]) else None)
                if low is None:
                    lines.append(f"{head}{stat_id}")
                elif top == first or high is None or high == low:
                    lines.append(f"{head}{stat_id} = {format_number(low)}")
                else:
                    lines.append(f"{head}{stat_id} = {format_number(low)}"
                                 f" (level {first}) – {format_number(high)}"
                                 f" (level {top})")
        else:
            lines.extend(f"{head}{stat_id}" for stat_id in stat_ids)
    return lines


def gem_detail(gem, skills):
    bodies = []
    for skill_id in dict.fromkeys(
            [gem["grantedEffectId"], *gem["additionalStatSets"]]):
        if skill_id and skill_id in skills:
            bodies.append(_top_level_fields(skills[skill_id]))
    if not bodies:
        return None
    main = bodies[0]
    summary = _lua_string(main.get("description")) or ""
    tags = [tag.strip() for tag in gem["tagString"].split(",") if tag.strip()]
    if not tags and gem["gemType"]:
        tags = [gem["gemType"]]
    stats = []
    if gem["tier"]:
        stats.append(f"Tier: {format_number(gem['tier'])}")
    if gem["weaponRequirements"]:
        stats.append(f"Weapon: {gem['weaponRequirements']}")
    cast_time = _lua_number(main.get("castTime"))
    if cast_time is not None:
        stats.append(f"Cast Time: {format_number(cast_time)}")
    for label, key in (("Requires Skill Types", "requireSkillTypes"),
                       ("Adds Skill Types", "addSkillTypes"),
                       ("Excludes Skill Types", "excludeSkillTypes")):
        types = re.findall(r"SkillType\.(\w+)", main.get(key) or "")
        if types:
            stats.append(f"{label}: {', '.join(types)}")
    stats.extend(_level_lines(main, gem["naturalMaxLevel"]))
    for label, key in (("Quality", "qualityStats"),
                       ("Alt Quality", "altQualityStats")):
        for stat_id, value in _stat_value_pairs(main.get(key)):
            stats.append(f"{label}: {stat_id} = {format_number(value)}")
    multi = len(bodies) > 1 or len(_indexed_entries(main.get("statSets"))) > 1
    for fields in bodies:
        if fields is not main:
            extra = _lua_string(fields.get("description"))
            if extra and extra != summary:
                stats.append(extra)
        stats.extend(_stat_set_lines(fields, gem["naturalMaxLevel"], multi))
    flavour = _string_list(main.get("flavourText"))
    stats.extend(flavour)
    return {"tags": tags, "summary": summary, "stats": stats}


# -------------------------------------------------------------------- uniques

SLOT_LABELS = {
    "amulet": "Amulet", "axe": "Axe", "belt": "Belt", "body": "Body Armour",
    "boots": "Boots", "bow": "Bow", "buckler": "Buckler", "claw": "Claw",
    "coin": "Coin", "crestshield": "Crest Shield", "crossbow": "Crossbow",
    "dagger": "Dagger", "flail": "Flail", "flask": "Flask", "focus": "Focus",
    "gloves": "Gloves", "helmet": "Helmet", "jewel": "Jewel", "mace": "Mace",
    "quarterstaff": "Quarterstaff", "quiver": "Quiver", "ring": "Ring",
    "sceptre": "Sceptre", "shield": "Shield", "soulcore": "Soul Core",
    "spear": "Spear", "staff": "Staff", "sword": "Sword",
    "talisman": "Talisman", "targe": "Targe", "tincture": "Tincture",
    "towershield": "Tower Shield", "traptool": "Trap Tool", "wand": "Wand",
}


def clean_mod_line(line):
    """Strip internal PoB2 {metadata:...} braces, keep the mod text/ranges."""
    text = line.strip()
    text = re.sub(r"\{[A-Za-z]+:[^}]*\}", "", text)
    text = re.sub(r"\b[A-Za-z]+\{([^}]*)\}", r"\1", text)
    return text.strip()


def _current_only(line, variants, versions):
    """True when a {variant:n}/{version:n} line is the current (last) one."""
    for key, total in (("variant", variants), ("version", versions)):
        match = re.search(r"\{%s:([\d,]+)\}" % key, line)
        if match and total:
            chosen = {int(part) for part in match.group(1).split(",")}
            if total not in chosen:
                return False
    return True


def parse_unique_blocks(text, slot=None):
    """name -> detail dict from [[...]] unique blocks in a Uniques file."""
    uniques = {}
    for block in re.findall(r"\[\[(.*?)\]\]", text, re.S):
        lines = [line.strip() for line in block.strip().splitlines()
                 if line.strip()]
        if len(lines) < 2:
            continue
        name, base_type = lines[0], lines[1]
        variants = sum(1 for line in lines if line.startswith("Variant:"))
        versions = sum(1 for line in lines if line.startswith("Version:"))
        stats = []
        for line in lines[2:]:
            if line.startswith(("Variant:", "Version:")):
                continue
            if not _current_only(line, variants, versions):
                continue
            cleaned = clean_mod_line(line)
            if cleaned:
                stats.append(cleaned)
        tags = ["Unique"]
        if slot and slot not in tags:
            tags.append(slot)
        uniques[name] = {"tags": tags, "summary": base_type, "stats": stats}
    return uniques


# ----------------------------------------------------------------------- main

def resolve_data_dir(pob2_dir):
    root = Path(pob2_dir)
    for candidate in (root / "src" / "Data", root / "Data", root):
        if (candidate / "Gems.lua").is_file():
            return candidate
    return None


def enrich(entities, tree, data_dir):
    report = {"matched": [], "unmatched": [], "skipped": []}
    matched, unmatched = enrich_passives(entities, tree)
    report["matched"].extend(matched)
    report["unmatched"].extend(unmatched)
    gems, skills, uniques = {}, {}, {}
    if data_dir is not None:
        gems = parse_gems_lua((data_dir / "Gems.lua").read_text(
            encoding="utf-8", errors="replace"))
        for path in sorted((data_dir / "Skills").glob("*.lua")):
            skills.update(parse_skills_lua(path.read_text(
                encoding="utf-8", errors="replace")))
        for path in sorted((data_dir / "Uniques").rglob("*.lua")):
            slot = SLOT_LABELS.get(path.stem.lower())
            uniques.update(parse_unique_blocks(path.read_text(
                encoding="utf-8", errors="replace"), slot=slot))
    for entity in entities:
        kind = entity.get("kind")
        if kind in PASSIVE_KINDS:
            continue
        if kind not in GEM_KINDS and kind != "unique":
            continue
        if data_dir is None:
            report["skipped"].append(entity["id"])
            continue
        detail = None
        if kind in GEM_KINDS and entity["name"] in gems:
            detail = gem_detail(gems[entity["name"]], skills)
        elif kind == "unique":
            detail = uniques.get(entity["name"])
        if detail is None:
            report["unmatched"].append(entity["id"])
            continue
        if not entity.get("poe2db_slug"):
            slug = slugify(entity["name"])
            if SLUG_RE.match(slug):
                entity["poe2db_slug"] = slug
        entity["detail"] = detail
        report["matched"].append(entity["id"])
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Enrich entities.json with full verbatim details from "
                    "data/tree.json and MIT PoB2 data "
                    f"({LICENSE}).")
    parser.add_argument("--tree", default="data/tree.json",
                        help="local distilled passive tree JSON")
    parser.add_argument("--entities", default="data/entities.json",
                        help="entities JSON to update in place")
    parser.add_argument("--pob2-dir", default=None,
                        help="local PathOfBuilding-PoE2 checkout (or its "
                             "src/Data directory) for gem/unique details")
    parser.add_argument("--dry-run", action="store_true",
                        help="report matches without writing entities")
    args = parser.parse_args(argv)
    try:
        tree = json.loads(Path(args.tree).read_text(encoding="utf-8"))
        entities = json.loads(Path(args.entities).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        print(f"enrich_entities_from_pob2: {error}", file=sys.stderr)
        return 1
    data_dir = None
    if args.pob2_dir:
        data_dir = resolve_data_dir(args.pob2_dir)
        if data_dir is None:
            print("enrich_entities_from_pob2: no src/Data/Gems.lua under "
                  f"{args.pob2_dir}", file=sys.stderr)
            return 1
    report = enrich(entities, tree, data_dir)
    print(f"enrich_entities_from_pob2: matched {len(report['matched'])}, "
          f"unmatched {len(report['unmatched'])}, "
          f"skipped {len(report['skipped'])} ({LICENSE})")
    for entity_id in report["unmatched"]:
        print(f"  unmatched: {entity_id} (existing detail preserved)")
    for entity_id in report["skipped"]:
        print(f"  skipped (no --pob2-dir): {entity_id}")
    if not args.dry_run:
        Path(args.entities).write_text(
            json.dumps(entities, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8")
        print(f"enrich_entities_from_pob2: wrote {args.entities}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
