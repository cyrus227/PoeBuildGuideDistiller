#!/usr/bin/env python3
"""Assemble _dist/ for local preview and GitHub Pages CI (stdlib only).

Shared by `python -m http.server -d _dist` locally and the Pages workflow,
so both serve identical structure. Generated files (index.json, prices.json)
live only in _dist/ and are never committed.
See docs/foundation_plan_v2_6.md sections 7 and 11.
"""

import argparse
import json
import shutil
import sys
from pathlib import Path


def copy_tree_contents(src, dst):
    dst.mkdir(parents=True, exist_ok=True)
    for entry in sorted(src.iterdir()):
        target = dst / entry.name
        if entry.is_dir():
            shutil.copytree(entry, target)
        else:
            shutil.copy2(entry, target)


def build_index(build_files):
    index = []
    for build_file in build_files:
        build = json.loads(build_file.read_text(encoding="utf-8"))
        if not isinstance(build, dict):
            raise ValueError(f"{build_file.name}: build JSON is not an object")
        evidence = build.get("evidence") or {}
        decision = build.get("decision") or {}
        contradictions = build.get("contradictions") or []
        unresolved = sum(
            1 for item in contradictions
            if isinstance(item, dict) and item.get("status") == "unresolved"
        )
        index.append({
            "slug": build.get("slug"),
            "title": build.get("title"),
            "class": build.get("class"),
            "ascendancy": build.get("ascendancy"),
            "league": build.get("league"),
            "patch": build.get("patch"),
            "verified_date": build.get("verified_date"),
            "evidence_grade": evidence.get("grade"),
            "scores": decision.get("scores"),
            "unresolved_contradictions": unresolved,
            "file": build_file.name,
        })
    return index


def assemble(out_dir, data_dir, site_dir, prices_file):
    out_resolved = out_dir.resolve()
    for protected, label in ((data_dir, "data"), (site_dir, "site")):
        protected_resolved = protected.resolve()
        if (out_resolved == protected_resolved
                or protected_resolved in out_resolved.parents
                or out_resolved in protected_resolved.parents):
            raise ValueError(f"--out-dir must not overlap the {label} directory")
    if out_resolved.parent == out_resolved:
        raise ValueError("--out-dir must not be a filesystem root")

    meta_path = data_dir / "meta.json"
    entities_path = data_dir / "entities.json"
    for required in (meta_path, entities_path):
        if not required.is_file():
            raise ValueError(f"missing required data file: {required}")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if prices_file is not None and not prices_file.is_file():
        raise ValueError(f"--prices-file not found: {prices_file}")
    # Parse builds before cleaning _dist so bad input leaves the old output intact.
    builds_src = data_dir / "builds"
    build_files = sorted(builds_src.glob("*.json")) if builds_src.is_dir() else []
    index = build_index(build_files)

    if out_dir.exists():
        shutil.rmtree(out_dir)
    data_out = out_dir / "data"
    builds_out = data_out / "builds"
    builds_out.mkdir(parents=True)

    if site_dir.is_dir():
        copy_tree_contents(site_dir, out_dir)
    else:
        print("Note: no site directory; assembling data only")

    shutil.copy2(meta_path, data_out / "meta.json")
    shutil.copy2(entities_path, data_out / "entities.json")
    tree_path = data_dir / "tree.json"
    if tree_path.is_file():
        shutil.copy2(tree_path, data_out / "tree.json")
    keywords_path = data_dir / "keywords.json"
    if keywords_path.is_file():
        shutil.copy2(keywords_path, data_out / "keywords.json")
    for sub in ("icons", "sources"):
        src = data_dir / sub
        if src.is_dir():
            copy_tree_contents(src, data_out / sub)

    for build_file in build_files:
        shutil.copy2(build_file, builds_out / build_file.name)
    (builds_out / "index.json").write_text(
        json.dumps(index, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    if prices_file is not None:
        shutil.copy2(prices_file, data_out / "prices.json")
    else:
        fallback = {"fetched_at": None, "league": meta.get("current_league"), "items": {}}
        (data_out / "prices.json").write_text(
            json.dumps(fallback, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"Assembled {out_dir}: {len(build_files)} builds, "
          f"prices={'file' if prices_file else 'fallback'}")
    return 0


def main(argv=None):
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Assemble _dist/ (stdlib only).")
    parser.add_argument("--out-dir", type=Path, default=repo_root / "_dist")
    parser.add_argument("--data-dir", type=Path, default=repo_root / "data")
    parser.add_argument("--site-dir", type=Path, default=repo_root / "site")
    parser.add_argument("--prices-file", type=Path, default=None)
    args = parser.parse_args(argv)
    try:
        return assemble(args.out_dir, args.data_dir, args.site_dir, args.prices_file)
    except (ValueError, OSError, json.JSONDecodeError) as exc:
        print(f"ERROR: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
