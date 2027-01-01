#!/usr/bin/env python3
"""Validate build guide data against schema/*.schema.json (stdlib only).

The schemas are the single source of truth. Only a small JSON Schema subset
is supported: required, type (including union arrays), enum, pattern,
properties, items, additionalProperties. Any other keyword in a schema is a
hard error (fail-fast) so rules are never silently ignored.

Exit code 1 on any Error; Warnings are printed but exit 0.
See docs/foundation_plan_v2_6.md sections 6 and 9.
"""

import argparse
import datetime
import json
import re
import sys
from pathlib import Path

SUPPORTED_KEYWORDS = {
    "required", "type", "enum", "pattern",
    "properties", "items", "additionalProperties",
}
TYPE_CHECKS = {
    "object": lambda v: isinstance(v, dict),
    "array": lambda v: isinstance(v, list),
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "null": lambda v: v is None,
}
ENTITY_KINDS = {
    "unique", "base", "skill_gem", "support_gem", "lineage_gem", "rune",
    "soul_core", "keystone", "notable", "ascendancy", "anoint",
}
REF_RE = re.compile(r"\[\[([^\[\]]+)\]\]")
STAT_ID_RE = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")
STALE_PRICE_DAYS = 14


class SchemaError(Exception):
    """A schema file is missing, invalid, or uses an unsupported keyword."""


def check_schema_keywords(schema, where):
    """Fail fast on any unsupported JSON Schema keyword, recursively."""
    if not isinstance(schema, dict):
        raise SchemaError(f"{where}: schema node is not an object")
    for key in schema:
        if key not in SUPPORTED_KEYWORDS:
            raise SchemaError(f"{where}: unsupported JSON Schema keyword {key!r}")
    types = schema.get("type")
    if types is not None:
        names = types if isinstance(types, list) else [types]
        for name in names:
            if name not in TYPE_CHECKS:
                raise SchemaError(f"{where}: unknown type {name!r}")
    for name, sub in schema.get("properties", {}).items():
        check_schema_keywords(sub, f"{where}.properties.{name}")
    if "items" in schema:
        check_schema_keywords(schema["items"], f"{where}.items")
    extra = schema.get("additionalProperties")
    if isinstance(extra, dict):
        check_schema_keywords(extra, f"{where}.additionalProperties")


def load_schema(schema_dir, name):
    path = schema_dir / f"{name}.schema.json"
    try:
        schema = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise SchemaError(f"missing schema file: {path.name}")
    except (OSError, json.JSONDecodeError) as exc:
        raise SchemaError(f"invalid schema file {path.name}: {exc}")
    check_schema_keywords(schema, name)
    return schema


def _enum_equal(value, option):
    if isinstance(value, bool) != isinstance(option, bool):
        return False
    return value == option


def validate(instance, schema, path, errors):
    """Validate instance against the supported schema subset."""
    if "enum" in schema and not any(_enum_equal(instance, o) for o in schema["enum"]):
        errors.append(f"{path}: {instance!r} is not one of {schema['enum']!r}")
        return
    types = schema.get("type")
    if types is not None:
        names = types if isinstance(types, list) else [types]
        if not any(TYPE_CHECKS[name](instance) for name in names):
            errors.append(f"{path}: expected type {'/'.join(names)}, got {type(instance).__name__}")
            return
    if "pattern" in schema and isinstance(instance, str):
        if not re.search(schema["pattern"], instance):
            errors.append(f"{path}: {instance!r} does not match pattern {schema['pattern']!r}")
    if isinstance(instance, dict):
        for key in schema.get("required", []):
            if key not in instance:
                errors.append(f"{path}: missing required field {key!r}")
        properties = schema.get("properties", {})
        for key, value in instance.items():
            if key in properties:
                validate(value, properties[key], f"{path}.{key}", errors)
            else:
                extra = schema.get("additionalProperties", True)
                if extra is False:
                    errors.append(f"{path}: unexpected field {key!r}")
                elif isinstance(extra, dict):
                    validate(value, extra, f"{path}.{key}", errors)
    if isinstance(instance, list) and "items" in schema:
        for index, value in enumerate(instance):
            validate(value, schema["items"], f"{path}[{index}]", errors)


def load_json(path, errors, label):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        errors.append(f"{label}: missing file {path.name}")
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f"{label}: invalid JSON in {path.name}: {exc}")
    return None


def check_data_file(data_dir, rel_path, label, errors):
    """A non-null data-relative path must exist and stay under data/."""
    target = (data_dir / rel_path).resolve()
    if data_dir.resolve() not in target.parents and target != data_dir.resolve():
        errors.append(f"{label}: path {rel_path!r} escapes the data directory")
    elif not target.is_file():
        errors.append(f"{label}: file not found under data/: {rel_path!r}")


def iter_strings(value, path):
    if isinstance(value, str):
        yield path, value
    elif isinstance(value, dict):
        for key, sub in value.items():
            yield from iter_strings(sub, f"{path}.{key}")
    elif isinstance(value, list):
        for index, sub in enumerate(value):
            yield from iter_strings(sub, f"{path}[{index}]")


def check_entity_refs(build, label, entities, errors):
    by_name = {}
    for entity in entities:
        if isinstance(entity, dict) and isinstance(entity.get("name"), str):
            by_name.setdefault(entity["name"], []).append(entity)
    for path, text in iter_strings(build, label):
        refs = REF_RE.findall(text)
        if "[[" in REF_RE.sub("", text):
            errors.append(f"{path}: malformed [[Entity]] reference in {text!r}")
        for ref in refs:
            if ":" in ref:
                kind, _, name = ref.partition(":")
                if kind not in ENTITY_KINDS:
                    errors.append(f"{path}: [[{ref}]] has unknown entity kind {kind!r}")
                    continue
                matches = [e for e in by_name.get(name, []) if e.get("kind") == kind]
            else:
                name = ref
                matches = by_name.get(name, [])
            if not matches:
                errors.append(f"{path}: dangling entity reference [[{ref}]]")
            elif len(matches) > 1:
                errors.append(
                    f"{path}: ambiguous entity reference [[{ref}]] "
                    f"({len(matches)} entities named {name!r}; use [[kind:{name}]])"
                )


def check_trade_query(query, path, errors):
    if not isinstance(query, dict):
        return
    stat_ids = []
    for index, stat in enumerate(query.get("stats") or []):
        if isinstance(stat, dict):
            stat_ids.append((f"{path}.stats[{index}]", stat.get("stat_id")))
    weighted = query.get("weighted_sum")
    terms = weighted.get("terms") if isinstance(weighted, dict) else None
    for index, term in enumerate(terms or []):
        if isinstance(term, dict):
            stat_ids.append((f"{path}.weighted_sum.terms[{index}]", term.get("stat_id")))
            if term.get("weight") == 0:
                errors.append(f"{path}.weighted_sum.terms[{index}]: weight must not be 0")
    if not stat_ids:
        errors.append(f"{path}: trade_query has no stats or weighted_sum terms (missing stat_id)")
    for where, stat_id in stat_ids:
        if not isinstance(stat_id, str) or not STAT_ID_RE.match(stat_id):
            errors.append(f"{where}: invalid stat_id {stat_id!r}")


def check_audit_sources(node, path, warnings):
    if isinstance(node, dict):
        if node.get("value") is not None and "source" in node and node.get("source") is None:
            warnings.append(f"{path}: numeric audit value has no source")
        for key, sub in node.items():
            check_audit_sources(sub, f"{path}.{key}", warnings)
    elif isinstance(node, list):
        for index, sub in enumerate(node):
            check_audit_sources(sub, f"{path}[{index}]", warnings)


def check_build(build, label, filename, data_dir, entities, build_schema, errors, warnings):
    if not isinstance(build, dict):
        return
    if build.get("schema_version") != 1:
        errors.append(f"{label}: schema_version must be 1, got {build.get('schema_version')!r}")
    slug = build.get("slug")
    if isinstance(slug, str) and not filename[: -len(".json")].endswith(slug):
        warnings.append(f"{label}: filename {filename!r} does not end with slug {slug!r}")

    evidence = build.get("evidence") or {}
    if evidence.get("grade") == "paper":
        errors.append(f"{label}: evidence.grade 'paper' is not allowed in Stage 2 builds")
    if not evidence.get("links"):
        errors.append(f"{label}: evidence.links must not be empty")
    verified_against = evidence.get("verified_against")
    if isinstance(verified_against, list) and evidence.get("grade") == "proven":
        has_primary_proof = any(
            isinstance(entry, dict)
            and entry.get("derivative") is not True
            and entry.get("type") in ("played", "pob_audit")
            for entry in verified_against
        )
        if not has_primary_proof:
            errors.append(
                f"{label}: evidence.grade 'proven' requires at least one non-derivative "
                "'played' or 'pob_audit' entry in evidence.verified_against"
            )

    contradictions = build.get("contradictions")
    if isinstance(contradictions, list):
        for index, item in enumerate(contradictions):
            if not isinstance(item, dict):
                continue
            if item.get("status") == "resolved":
                res = item.get("resolution")
                if not isinstance(res, str) or not res.strip():
                    errors.append(
                        f"{label}.contradictions[{index}]: resolved contradiction must have non-empty resolution"
                    )

    tree_prog = (build.get("tree") or {}).get("progression")
    if isinstance(tree_prog, list):
        prev_level = 0
        for index, stage in enumerate(tree_prog):
            if not isinstance(stage, dict):
                continue
            lvl = stage.get("level")
            if isinstance(lvl, int) and not isinstance(lvl, bool):
                if lvl <= prev_level:
                    errors.append(
                        f"{label}.tree.progression[{index}]: level {lvl} must be greater than previous ({prev_level})"
                    )
                prev_level = lvl

    links = build.get("links") or {}
    if links.get("poe_ninja_url") is None:
        warnings.append(f"{label}: links.poe_ninja_url is null")
    if links.get("source_file") is None:
        warnings.append(f"{label}: links.source_file is null")
    elif isinstance(links.get("source_file"), str):
        check_data_file(data_dir, links["source_file"], f"{label}.links.source_file", errors)
    tree = build.get("tree") or {}
    if isinstance(tree.get("tree_image"), str):
        check_data_file(data_dir, tree["tree_image"], f"{label}.tree.tree_image", errors)

    snapshot = build.get("price_snapshot_date")
    if isinstance(snapshot, str):
        try:
            snapshot_date = datetime.date.fromisoformat(snapshot)
        except ValueError:
            errors.append(f"{label}: price_snapshot_date {snapshot!r} is not a valid date")
        else:
            age = (datetime.date.today() - snapshot_date).days
            if age > STALE_PRICE_DAYS:
                warnings.append(
                    f"{label}: price_snapshot_date {snapshot} is {age} days old "
                    f"(> {STALE_PRICE_DAYS})"
                )
            elif age < 0:
                warnings.append(f"{label}: price_snapshot_date {snapshot} is in the future")

    check_audit_sources(build.get("audit"), f"{label}.audit", warnings)

    sections = ("skills", "gear", "leveling", "checklist")
    base_ids = {}
    for section in sections:
        for index, item in enumerate(build.get(section) or []):
            if not isinstance(item, dict):
                continue
            item_id = item.get("id")
            if not isinstance(item_id, str) or not item_id:
                errors.append(f"{label}.{section}[{index}]: missing stable id")
            elif item_id in base_ids:
                errors.append(
                    f"{label}: duplicate stable id {item_id!r} "
                    f"({base_ids[item_id]} and {section}[{index}])"
                )
            else:
                base_ids[item_id] = f"{section}[{index}]"
            if section == "gear":
                check_trade_query(item.get("trade_query"), f"{label}.gear[{index}].trade_query", errors)

    item_schemas = {
        section: build_schema["properties"][section]["items"] for section in sections
    }
    variants = build.get("variants") or {}
    if isinstance(variants, dict):
        for variant_name, variant in variants.items():
            if not isinstance(variant, dict):
                continue
            for section in sections:
                seen = set()
                for index, item in enumerate(variant.get(section) or []):
                    if not isinstance(item, dict):
                        continue
                    where = f"{label}.variants.{variant_name}.{section}[{index}]"
                    item_id = item.get("id")
                    if item_id in seen:
                        errors.append(f"{where}: duplicate stable id {item_id!r} in variant")
                    seen.add(item_id)
                    if item.get("_remove") is True:
                        if set(item) - {"id", "_remove"}:
                            errors.append(f"{where}: _remove entry must contain only id and _remove")
                        elif item_id not in base_ids:
                            warnings.append(f"{where}: _remove id {item_id!r} not found in base build")
                    elif "_remove" in item:
                        errors.append(f"{where}: _remove must be true when present")
                    else:
                        # Variants replace whole entries by id (plan section 6),
                        # so a non-remove entry must be a complete item.
                        validate(item, item_schemas[section], where, errors)
                    if section == "gear" and item.get("_remove") is not True:
                        check_trade_query(item.get("trade_query"), f"{where}.trade_query", errors)

    check_entity_refs(build, label, entities, errors)


def run(data_dir, schema_dir):
    errors, warnings = [], []
    schemas = {name: load_schema(schema_dir, name) for name in ("meta", "entities", "build")}

    meta = load_json(data_dir / "meta.json", errors, "meta")
    if meta is not None:
        validate(meta, schemas["meta"], "meta", errors)

    entities = load_json(data_dir / "entities.json", errors, "entities")
    if entities is not None:
        validate(entities, schemas["entities"], "entities", errors)
    if not isinstance(entities, list):
        entities = []
    seen_entity_ids = set()
    for index, entity in enumerate(entities):
        if not isinstance(entity, dict):
            continue
        where = f"entities[{index}]"
        entity_id = entity.get("id")
        if entity_id in seen_entity_ids:
            errors.append(f"{where}: duplicate entity id {entity_id!r}")
        seen_entity_ids.add(entity_id)
        if isinstance(entity_id, str) and ":" in entity_id:
            if entity_id.split(":", 1)[0] != entity.get("kind"):
                errors.append(f"{where}: id prefix does not match kind {entity.get('kind')!r}")
        if entity.get("poe2db_slug") is None:
            warnings.append(f"{where} ({entity.get('name')}): poe2db_slug is null")
        if entity.get("icon") is None:
            warnings.append(f"{where} ({entity.get('name')}): icon is null")
        elif isinstance(entity.get("icon"), str):
            check_data_file(data_dir, entity["icon"], f"{where}.icon", errors)

    builds_dir = data_dir / "builds"
    build_files = sorted(builds_dir.glob("*.json")) if builds_dir.is_dir() else []
    seen_slugs = set()
    for build_file in build_files:
        label = f"builds/{build_file.name}"
        build = load_json(build_file, errors, label)
        if build is None:
            continue
        validate(build, schemas["build"], label, errors)
        if isinstance(build, dict) and isinstance(build.get("slug"), str):
            if build["slug"] in seen_slugs:
                errors.append(f"{label}: duplicate build slug {build['slug']!r}")
            seen_slugs.add(build["slug"])
        check_build(build, label, build_file.name, data_dir, entities,
                    schemas["build"], errors, warnings)

    keywords_path = data_dir / "keywords.json"
    keywords = []
    if keywords_path.is_file():
        keywords_schema = load_schema(schema_dir, "keywords")
        keywords = load_json(keywords_path, errors, "keywords")
        if keywords is not None:
            validate(keywords, keywords_schema, "keywords", errors)
        if not isinstance(keywords, list):
            keywords = []
        seen_keyword_ids = set()
        for index, keyword in enumerate(keywords):
            if not isinstance(keyword, dict):
                continue
            keyword_id = keyword.get("id")
            if keyword_id in seen_keyword_ids:
                errors.append(
                    f"keywords[{index}]: duplicate keyword id {keyword_id!r}")
            seen_keyword_ids.add(keyword_id)

    for warning in warnings:
        print(f"WARNING: {warning}")
    for error in errors:
        print(f"ERROR: {error}")
    print(f"Validated meta, {len(entities)} entities, {len(build_files)} builds, "
          f"{len(keywords)} keywords: "
          f"{len(errors)} errors, {len(warnings)} warnings")
    return 1 if errors else 0


def main(argv=None):
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Validate build guide data (stdlib only).")
    parser.add_argument("--data-dir", type=Path, default=repo_root / "data")
    parser.add_argument("--schema-dir", type=Path, default=repo_root / "schema")
    args = parser.parse_args(argv)
    try:
        return run(args.data_dir, args.schema_dir)
    except SchemaError as exc:
        print(f"ERROR: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
