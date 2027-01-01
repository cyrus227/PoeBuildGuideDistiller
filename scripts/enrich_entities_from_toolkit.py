#!/usr/bin/env python3
"""Enrich data/entities.json from offline @poe2-toolkit extractor output.

Consumes JSON produced locally by the @poe2-toolkit extractors
(``gems/gems.json``, ``gems/gem_scaling.json``, ``items/items.json`` and
``tooltip/tooltips.json`` under ``--toolkit-dir``) to upgrade gem detail
from raw internal stat IDs to human-readable in-game English stat lines,
fill empty unique entities, and generate a lean ``data/keywords.json``.

Stdlib only, no network calls. Never copies art, icons or fonts from the
toolkit directory; only the JSON files named above are read.

Attribution: the extractor output format comes from @poe2-toolkit
(rajtik76/poe2-toolkit), MIT-licensed code only; the underlying game data
is extracted offline from the official patch server by that tool. This
script contains no @poe2-toolkit code.
"""

import argparse
import json
import re
import sys
from pathlib import Path

GEM_KINDS = {"skill_gem", "support_gem", "lineage_gem"}
MARKUP_RE = re.compile(r"\[([^\[\]|]+)(?:\|([^\[\]]*))?\]")
EN_DASH = "\u2013"


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def fmt_number(value):
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def fmt_range(value, suffix=""):
    """Format a number or {from, to} range, e.g. ``13-47%`` (en dash)."""
    if is_number(value):
        return f"{fmt_number(value)}{suffix}"
    if isinstance(value, dict):
        low, high = value.get("from"), value.get("to")
        if is_number(low) and is_number(high):
            if low == high:
                return f"{fmt_number(low)}{suffix}"
            return f"{fmt_number(low)}{EN_DASH}{fmt_number(high)}{suffix}"
        if is_number(low):
            return f"{fmt_number(low)}{suffix}"
        if is_number(high):
            return f"{fmt_number(high)}{suffix}"
    return None


def range_positive(value):
    if is_number(value):
        return value > 0
    if isinstance(value, dict):
        return any(is_number(value.get(k)) and value[k] > 0
                   for k in ("from", "to"))
    return False


def text_lines(value):
    """Coerce a list of strings / {text} dicts (or one string) to lines."""
    if isinstance(value, str):
        return [value] if value.strip() else []
    lines = []
    if isinstance(value, list):
        for entry in value:
            if isinstance(entry, str) and entry.strip():
                lines.append(entry)
            elif isinstance(entry, dict):
                text = entry.get("text")
                if isinstance(text, str) and text.strip():
                    lines.append(text)
    return lines


def first_level(scaling):
    levels = scaling.get("levels") if isinstance(scaling, dict) else None
    if isinstance(levels, list) and levels and isinstance(levels[0], dict):
        return levels[0]
    return {}


def scaling_range(scaling):
    rng = scaling.get("range") if isinstance(scaling, dict) else None
    return rng if isinstance(rng, dict) else {}


def dedupe(lines):
    seen = set()
    out = []
    for line in lines:
        if line not in seen:
            seen.add(line)
            out.append(line)
    return out


def additional_set_lines(additional_sets, prefix=""):
    lines = []
    if not isinstance(additional_sets, list):
        return lines
    for extra in additional_sets:
        if not isinstance(extra, dict):
            continue
        label = extra.get("label")
        label_prefix = f"[{label}] " if isinstance(label, str) and label.strip() else ""
        head = f"{prefix}{label_prefix}"
        attack_damage = fmt_range(extra.get("attackDamage"), "%")
        if attack_damage is not None:
            lines.append(f"{head}Attack Damage: {attack_damage}")
        for line in text_lines(extra.get("stats")):
            lines.append(f"{head}{line}")
    return lines


def quality_lines(quality_range, prefix=""):
    return [f"{prefix}Quality (0{EN_DASH}20%): {line}"
            for line in text_lines(quality_range)]


def granted_skill_lines(granted, top_name):
    lines = []
    if not isinstance(granted, list):
        return lines
    for sub in granted:
        if not isinstance(sub, dict):
            continue
        label = sub.get("label") or sub.get("name")
        prefix = ""
        if isinstance(label, str) and label.strip() and label != top_name:
            prefix = f"[{label}] "
        rng = scaling_range(sub)
        level = first_level(sub)
        costs = text_lines(rng.get("costs")) or text_lines(level.get("costs"))
        if costs:
            lines.append(f"{prefix}Cost: {', '.join(costs)}")
        attack_damage = fmt_range(rng.get("attackDamage"), "%")
        if attack_damage is not None:
            lines.append(f"{prefix}Attack Damage: {attack_damage}")
        stats = text_lines(rng.get("stats"))
        if not stats:
            stats = text_lines(level.get("stats"))
        lines.extend(f"{prefix}{line}" for line in stats)
        lines.extend(additional_set_lines(rng.get("additionalStatSets"), prefix))
        quality = sub.get("qualityRange")
        if quality is None:
            quality = rng.get("qualityRange", level.get("qualityRange"))
        lines.extend(quality_lines(quality, prefix))
    return lines


def gem_stat_lines(entity, gem, scaling):
    """Human-readable stat lines for one matched gem (no internal IDs)."""
    rng = scaling_range(scaling)
    level = first_level(scaling)
    lines = []

    tier = gem.get("tier")
    if isinstance(tier, int) and not isinstance(tier, bool) and tier > 0:
        lines.append(f"Tier: {tier}")
    weapon = gem.get("weaponRequirement")
    if isinstance(weapon, dict) and isinstance(weapon.get("text"), str) \
            and weapon["text"].strip():
        lines.append(f"Weapon: {weapon['text']}")
    support_req = gem.get("supportRequirement")
    if isinstance(support_req, str) and support_req.strip():
        lines.append(f"Support Requirement: {support_req}")
    cast_time = level.get("castTime")
    if entity.get("kind") == "skill_gem" and is_number(cast_time) and cast_time > 0:
        lines.append(f"Cast Time: {fmt_number(cast_time)}s")
    costs = text_lines(rng.get("costs")) or text_lines(level.get("costs"))
    if costs:
        lines.append(f"Cost: {', '.join(costs)}")
    cost_multiplier = level.get("costMultiplier")
    if is_number(cost_multiplier):
        lines.append(f"Cost Multiplier: {fmt_number(cost_multiplier)}%")
    reservation = fmt_range(rng.get("reservation", level.get("reservation")))
    if reservation is not None:
        lines.append(f"Reservation: {reservation}")
    cooldown = fmt_range(rng.get("cooldown", level.get("cooldown")), "s")
    if cooldown is not None:
        lines.append(f"Cooldown: {cooldown}")
    attack_damage = fmt_range(rng.get("attackDamage"), "%")
    if attack_damage is not None:
        lines.append(f"Attack Damage: {attack_damage}")
    attack_speed = fmt_range(rng.get("attackSpeed"), "% of base")
    if attack_speed is not None:
        lines.append(f"Attack Speed: {attack_speed}")
    crit = rng.get("spellCritChance")
    if not range_positive(crit):
        crit = rng.get("attackCritChance")
    if range_positive(crit):
        crit_text = fmt_range(crit, "%")
        if crit_text is not None:
            lines.append(f"Critical Strike Chance: {crit_text}")

    stats = text_lines(rng.get("stats"))
    if not stats:
        stats = text_lines(level.get("stats"))
    lines.extend(stats)
    lines.extend(additional_set_lines(rng.get("additionalStatSets")))

    top_name = gem.get("name") or entity.get("name")
    lines.extend(granted_skill_lines(scaling.get("grantedSkills"), top_name))

    quality = scaling.get("qualityRange")
    if quality is None:
        quality = rng.get("qualityRange", level.get("qualityRange"))
    lines.extend(quality_lines(quality))
    return dedupe(lines)


def gem_match_score(kind, gem):
    """Lower is better; kind-appropriate candidates first."""
    gem_type = gem.get("type")
    lineage = gem.get("lineage") is True
    if kind == "support_gem":
        if gem_type == "support" and not lineage:
            return 0
        if gem_type == "support":
            return 1
        return 2
    if kind == "lineage_gem":
        if lineage:
            return 0
        if gem_type == "support":
            return 1
        return 2
    # skill_gem
    if gem_type != "support" and not lineage:
        return 0
    if gem_type != "support":
        return 1
    return 2


def match_gem(entity, gems):
    name = entity.get("name")
    if not isinstance(name, str):
        return None, None
    candidates = [
        (gem_match_score(entity.get("kind"), gem), index, item_id, gem)
        for index, (item_id, gem) in enumerate(gems.items())
        if isinstance(gem, dict)
        and isinstance(gem.get("name"), str)
        and gem["name"].lower() == name.lower()
    ]
    if not candidates:
        return None, None
    candidates.sort(key=lambda c: (c[0], c[1]))
    return candidates[0][2], candidates[0][3]


def collect_markup_refs(value, refs):
    if isinstance(value, str):
        refs.update(m.group(1) for m in MARKUP_RE.finditer(value))
    elif isinstance(value, list):
        for entry in value:
            collect_markup_refs(entry, refs)


def gem_markup_refs(gem, scaling):
    refs = set()
    collect_markup_refs(gem.get("descriptionMarkup"), refs)
    collect_markup_refs(gem.get("tagsMarkup"), refs)

    def from_scaling(node):
        rng = scaling_range(node)
        collect_markup_refs(rng.get("statsMarkup"), refs)
        additional = rng.get("additionalStatSets")
        if isinstance(additional, list):
            for extra in additional:
                if isinstance(extra, dict):
                    collect_markup_refs(extra.get("statsMarkup"), refs)

    from_scaling(scaling)
    granted = scaling.get("grantedSkills")
    if isinstance(granted, list):
        for sub in granted:
            if isinstance(sub, dict):
                collect_markup_refs(sub.get("descriptionMarkup"), refs)
                collect_markup_refs(sub.get("tagsMarkup"), refs)
                from_scaling(sub)
    return refs


def enrich_gem(entity, gem, scaling):
    existing = entity.get("detail") if isinstance(entity.get("detail"), dict) else {}
    tags = gem.get("tags")
    if not (isinstance(tags, list) and tags
            and all(isinstance(t, str) for t in tags)):
        tags = existing.get("tags") if isinstance(existing.get("tags"), list) else []
    summary = gem.get("description")
    if not (isinstance(summary, str) and summary.strip()):
        summary = ""
        granted = scaling.get("grantedSkills")
        if isinstance(granted, list):
            for sub in granted:
                if isinstance(sub, dict) and isinstance(sub.get("description"), str) \
                        and sub["description"].strip():
                    summary = sub["description"]
                    break
        if not summary and isinstance(existing.get("summary"), str):
            summary = existing["summary"]
    stats = gem_stat_lines(entity, gem, scaling)
    if not stats and isinstance(existing.get("stats"), list):
        stats = existing["stats"]
    entity["detail"] = {"tags": list(tags), "summary": summary, "stats": stats}


def enrich_unique(entity, item):
    existing = entity.get("detail") if isinstance(entity.get("detail"), dict) else None
    if existing is not None and existing.get("stats"):
        return False  # preserve already-enriched uniques untouched
    category = item.get("category")
    gear_category = item.get("gearCategory")
    if isinstance(gear_category, str) and gear_category.strip():
        tags = [gear_category]
    elif isinstance(category, str) and category.strip():
        tags = [category]
    elif existing is not None and isinstance(existing.get("tags"), list):
        tags = list(existing["tags"])
    else:
        tags = []
    flavour = item.get("flavourText")
    if isinstance(flavour, list):
        flavour = next((f for f in flavour
                        if isinstance(f, str) and f.strip()), "")
    if not (isinstance(flavour, str) and flavour.strip()):
        flavour = existing.get("summary", "") if existing is not None else ""
        if not isinstance(flavour, str):
            flavour = ""
    stats = []
    if isinstance(category, str) and category.strip():
        stats.append(f"Category: {category}")
    limit = item.get("limit")
    if isinstance(limit, int) and not isinstance(limit, bool) and limit > 0:
        stats.append(f"Limited to: {limit}")
    stats.extend(text_lines(item.get("implicits")))
    entity["detail"] = {"tags": tags, "summary": flavour, "stats": dedupe(stats)}
    return True


def strip_markup(text):
    replaced = MARKUP_RE.sub(lambda m: m.group(2) if m.group(2) else m.group(1), text)
    paragraphs = []
    for paragraph in re.split(r"\n\s*\n", replaced):
        lines = [re.sub(r"[ \t]+", " ", line).strip()
                 for line in paragraph.split("\n")]
        cleaned = "\n".join(line for line in lines if line)
        if cleaned:
            paragraphs.append(cleaned)
    return "\n\n".join(paragraphs)


def slugify(key):
    slug = re.sub(r"[^a-z0-9]+", "-", key.lower()).strip("-")
    return slug or "keyword"


def iter_build_strings(builds_dir):
    if builds_dir is None or not builds_dir.is_dir():
        return
    for build_file in sorted(builds_dir.glob("*.json")):
        try:
            data = json.loads(build_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        stack = [data]
        while stack:
            node = stack.pop()
            if isinstance(node, str):
                yield node
            elif isinstance(node, dict):
                stack.extend(node.values())
            elif isinstance(node, list):
                stack.extend(node)


def extract_keywords(tooltips, markup_refs, entities, builds_dir):
    keywords = tooltips.get("keywords") if isinstance(tooltips, dict) else None
    if not isinstance(keywords, dict):
        keywords = {}
    selected = {key for key in markup_refs if key in keywords}

    haystacks = []
    for entity in entities:
        detail = entity.get("detail") if isinstance(entity, dict) else None
        if isinstance(detail, dict):
            if isinstance(detail.get("summary"), str):
                haystacks.append(detail["summary"])
            haystacks.extend(text_lines(detail.get("stats")))
            haystacks.extend(text_lines(detail.get("tags")))
    haystacks.extend(iter_build_strings(builds_dir))

    for key, entry in keywords.items():
        if key in selected or not isinstance(entry, dict):
            continue
        term = entry.get("term")
        if not isinstance(term, str) or len(term) < 3:
            continue
        pattern = re.compile(r"\b" + re.escape(term) + r"\b", re.IGNORECASE)
        if any(pattern.search(text) for text in haystacks):
            selected.add(key)

    out = []
    used_ids = set()
    for key in sorted(selected, key=lambda k: (slugify(k), k)):
        entry = keywords.get(key)
        if not isinstance(entry, dict):
            continue
        term = entry.get("term")
        definition = entry.get("definition")
        if not isinstance(term, str) or not term.strip():
            term = key
        if not isinstance(definition, str) or not definition.strip():
            continue
        slug = slugify(key)
        candidate, suffix = slug, 2
        while candidate in used_ids:
            candidate = f"{slug}-{suffix}"
            suffix += 1
        used_ids.add(candidate)
        out.append({"id": candidate, "term": term,
                    "definition": strip_markup(definition)})
    out.sort(key=lambda item: item["id"])
    return out


def load_optional_json(path, label, warnings):
    if not path.is_file():
        warnings.append(f"{label} not found at {path}; skipping")
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"invalid {label} at {path}: {exc}") from exc


def run(toolkit_dir, entities_path, builds_dir, keywords_out, dry_run):
    if not toolkit_dir.is_dir():
        raise ValueError(f"--toolkit-dir not found: {toolkit_dir}")
    warnings = []
    gems = load_optional_json(toolkit_dir / "gems" / "gems.json",
                              "gems/gems.json", warnings) or {}
    scaling_by_id = load_optional_json(
        toolkit_dir / "gems" / "gem_scaling.json",
        "gems/gem_scaling.json", warnings) or {}
    items = load_optional_json(toolkit_dir / "items" / "items.json",
                               "items/items.json", warnings) or {}
    tooltips = None
    if keywords_out is not None:
        tooltips_path = toolkit_dir / "tooltip" / "tooltips.json"
        if not tooltips_path.is_file():
            raise ValueError(
                f"--keywords-out requires tooltip/tooltips.json, "
                f"not found at {tooltips_path} (pass --no-keywords to skip)")
        tooltips = load_optional_json(tooltips_path, "tooltip/tooltips.json",
                                      warnings) or {}
    if not isinstance(gems, dict):
        raise ValueError("gems/gems.json is not an object")
    if not isinstance(scaling_by_id, dict):
        raise ValueError("gems/gem_scaling.json is not an object")
    if not isinstance(items, dict):
        raise ValueError("items/items.json is not an object")

    try:
        entities = json.loads(entities_path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ValueError(f"entities file not found: {entities_path}") from exc
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"invalid entities file {entities_path}: {exc}") from exc
    if not isinstance(entities, list):
        raise ValueError(f"{entities_path} is not a JSON array")

    uniques_by_name = {}
    for item in items.values():
        if isinstance(item, dict) and item.get("rarity") == "unique" \
                and isinstance(item.get("name"), str):
            uniques_by_name.setdefault(item["name"].lower(), item)

    markup_refs = set()
    gems_enriched = uniques_filled = uniques_preserved = 0
    unmatched = []
    for entity in entities:
        if not isinstance(entity, dict):
            continue
        kind = entity.get("kind")
        if kind in GEM_KINDS:
            item_id, gem = match_gem(entity, gems)
            if gem is None:
                unmatched.append(entity.get("name"))
                continue
            scaling = scaling_by_id.get(item_id)
            if not isinstance(scaling, dict):
                scaling = {}
            markup_refs.update(gem_markup_refs(gem, scaling))
            enrich_gem(entity, gem, scaling)
            gems_enriched += 1
        elif kind == "unique":
            name = entity.get("name")
            item = uniques_by_name.get(name.lower()) \
                if isinstance(name, str) else None
            if item is None:
                continue
            if enrich_unique(entity, item):
                uniques_filled += 1
            else:
                uniques_preserved += 1
        # Passives (notable/keystone/ascendancy/anoint) and all other
        # kinds are left completely untouched.

    keywords = None
    if keywords_out is not None:
        keywords = extract_keywords(tooltips, markup_refs, entities, builds_dir)

    for warning in warnings:
        print(f"WARNING: {warning}")
    if unmatched:
        print(f"WARNING: {len(unmatched)} gems unmatched in gems.json: "
              f"{', '.join(str(n) for n in unmatched)}")
    print(f"Gems enriched: {gems_enriched}; uniques filled: {uniques_filled}; "
          f"uniques preserved: {uniques_preserved}"
          + (f"; keywords selected: {len(keywords)}" if keywords is not None else ""))
    if dry_run:
        print("Dry run: no files written")
        return 0
    entities_path.write_text(
        json.dumps(entities, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8")
    print(f"Wrote {entities_path}")
    if keywords is not None:
        keywords_out.parent.mkdir(parents=True, exist_ok=True)
        keywords_out.write_text(
            json.dumps(keywords, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8")
        print(f"Wrote {keywords_out}")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Enrich entities from offline @poe2-toolkit output.")
    parser.add_argument("--toolkit-dir", type=Path, required=True,
                        help="root containing gems/, items/, tooltip/ JSON")
    parser.add_argument("--entities", type=Path,
                        default=Path("data/entities.json"))
    parser.add_argument("--builds-dir", type=Path, default=Path("data/builds"))
    parser.add_argument("--keywords-out", type=Path,
                        default=Path("data/keywords.json"))
    parser.add_argument("--no-keywords", action="store_true",
                        help="skip keyword extraction")
    parser.add_argument("--dry-run", action="store_true",
                        help="print summary without writing files")
    args = parser.parse_args(argv)
    try:
        return run(args.toolkit_dir, args.entities, args.builds_dir,
                   None if args.no_keywords else args.keywords_out,
                   args.dry_run)
    except ValueError as exc:
        print(f"ERROR: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
