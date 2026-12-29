#!/usr/bin/env python3
"""Distill upstream PoB2 passive tree data into compact data/tree.json.

Input: GGG-style passive tree JSON as shipped with the MIT-licensed
PathOfBuildingCommunity/PathOfBuilding-PoE2 project:
  { "groups": { "<gid>": {x, y, ...} } | [ {x, y, ...}, ... ],
    "nodes":  { "<id>": {...} } | [ {...}, ... ],
    "constants": { "orbitRadii": [...], "skillsPerOrbit": [...] } }

Output (compact, UTF-8):
  { "patch": str,
    "license": "MIT (PathOfBuildingCommunity/PathOfBuilding-PoE2)",
    "nodes": { "<id>": {name, kind, x, y, stats, out} } }
  kind: normal | notable | keystone | mastery | socket | start | ascendancy

Coordinates: pre-computed node x/y win; otherwise computed from the node's
group centre + orbit radius at angle 2*pi*orbitIndex/skillsPerOrbit[orbit]
(index 0 at the top of the orbit, +y downwards, matching screen space).
Proxy nodes and nodes without resolvable coordinates are dropped; empty
normal nodes (no name, no stats) are dropped too. Python 3 stdlib only.
"""

import argparse
import json
import math
import sys
from pathlib import Path

LICENSE = "MIT (PathOfBuildingCommunity/PathOfBuilding-PoE2)"


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) \
        and math.isfinite(value)


def as_int(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            return None
    return None


def index_by_id(items):
    """Accept a dict keyed by id or a 1-based Lua-exported list; return {int_id: item}."""
    indexed = {}
    if isinstance(items, dict):
        pairs = items.items()
    elif isinstance(items, list):
        pairs = enumerate(items, start=1)
    else:
        return indexed
    for key, item in pairs:
        if not isinstance(item, dict):
            continue
        item_id = as_int(item.get("id", key))
        if item_id is None:
            item_id = as_int(key)
        if item_id is not None:
            indexed[item_id] = item
    return indexed


def classify_kind(node):
    if node.get("isKeystone"):
        return "keystone"
    if node.get("isNotable"):
        return "notable"
    if node.get("isMastery"):
        return "mastery"
    if node.get("isJewelSocket"):
        return "socket"
    if (node.get("classStartIndex") is not None
            or node.get("isAscendancyStart")
            or bool(node.get("classesStart"))):
        return "start"
    if node.get("ascendancyName"):
        return "ascendancy"
    return "normal"


def node_position(node, groups, orbit_radii, skills_per_orbit):
    if is_number(node.get("x")) and is_number(node.get("y")):
        return float(node["x"]), float(node["y"])
    group = groups.get(as_int(node.get("group")))
    if group is None or not is_number(group.get("x")) \
            or not is_number(group.get("y")):
        return None
    orbit = as_int(node.get("orbit")) or 0
    orbit_index = as_int(node.get("orbitIndex")) or 0
    if orbit < 0 or orbit >= len(orbit_radii) \
            or not is_number(orbit_radii[orbit]):
        return None
    radius = float(orbit_radii[orbit])
    if radius == 0:
        return float(group["x"]), float(group["y"])
    if orbit >= len(skills_per_orbit) \
            or not is_number(skills_per_orbit[orbit]) \
            or skills_per_orbit[orbit] <= 0:
        return None
    angle = 2 * math.pi * orbit_index / skills_per_orbit[orbit]
    return (float(group["x"]) + radius * math.sin(angle),
            float(group["y"]) - radius * math.cos(angle))


def convert(upstream, patch=None):
    if not isinstance(upstream, dict):
        raise ValueError("upstream tree JSON must be an object")
    constants = upstream.get("constants") or {}
    orbit_radii = constants.get("orbitRadii") or []
    skills_per_orbit = constants.get("skillsPerOrbit") or []
    groups = index_by_id(upstream.get("groups"))
    raw_nodes = upstream.get("nodes")
    if isinstance(raw_nodes, dict):
        node_items = raw_nodes.items()
    elif isinstance(raw_nodes, list):
        node_items = [(node.get("skill", node.get("id")), node)
                      for node in raw_nodes if isinstance(node, dict)]
    else:
        raise ValueError("upstream tree JSON has no nodes object/list")

    nodes = {}
    for key, node in node_items:
        if (not isinstance(node, dict)
                or node.get("isProxy")
                or node.get("isOnlyImage")):
            continue
        node_id = as_int(node.get("skill", key))
        if node_id is None:
            node_id = as_int(key)
        if node_id is None:
            continue
        position = node_position(node, groups, orbit_radii, skills_per_orbit)
        if position is None:
            continue
        name = node.get("name") if isinstance(node.get("name"), str) else ""
        stats = [line for line in node.get("stats") or []
                 if isinstance(line, str) and line != ""]
        kind = classify_kind(node)
        if kind == "normal" and name == "" and not stats:
            continue  # empty placeholder node
        out = []
        raw_targets = list(node.get("out") or [])
        for conn in node.get("connections") or []:
            raw_targets.append(conn.get("id") if isinstance(conn, dict) else conn)
        for target in raw_targets:
            target_id = as_int(target)
            if target_id is not None and target_id != node_id \
                    and target_id not in out:
                out.append(target_id)
        nodes[str(node_id)] = {
            "name": name,
            "kind": kind,
            "x": round(position[0], 2),
            "y": round(position[1], 2),
            "stats": stats,
            "out": out,
        }
    resolved_patch = patch or upstream.get("patch") \
        or upstream.get("version") or "unknown"
    return {
        "patch": str(resolved_patch),
        "license": LICENSE,
        "nodes": {key: nodes[key] for key in sorted(nodes, key=int)},
    }


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Build compact data/tree.json from upstream MIT "
                    "PoB2 passive tree JSON.")
    parser.add_argument("--input", required=True,
                        help="upstream tree JSON path")
    parser.add_argument("--out", required=True,
                        help="output data/tree.json path")
    parser.add_argument("--patch", default=None,
                        help="patch label stored in the output "
                             "(default: upstream patch/version, else unknown)")
    args = parser.parse_args(argv)
    try:
        upstream = json.loads(Path(args.input).read_text(encoding="utf-8"))
        result = convert(upstream, patch=args.patch)
    except (OSError, ValueError) as error:
        print(f"build_tree_json: {error}", file=sys.stderr)
        return 1
    if not result["nodes"]:
        print("build_tree_json: no usable nodes in input", file=sys.stderr)
        return 1
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8")
    print(f"build_tree_json: wrote {len(result['nodes'])} nodes "
          f"(patch {result['patch']}) to {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
