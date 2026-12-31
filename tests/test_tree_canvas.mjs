// Node stdlib tests for the interactive passive tree canvas (M3C).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

import {
  computeTreeDiff, computeBounds, worldToScreen, screenToWorld,
  hitTestNode, drawTree, isAscendancyBridgeEdge,
} from "../site/tree-canvas.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(repoRoot, path), "utf8")
  .replaceAll("\r\n", "\n");

const FIXTURE = {
  patch: "0.4.0",
  license: "MIT (PathOfBuildingCommunity/PathOfBuilding-PoE2)",
  nodes: {
    1: { name: "Start", kind: "start", x: 0, y: 0, stats: [], out: [2] },
    2: { name: "Example Notable", kind: "notable", x: 100, y: 0,
      stats: ["+10% to Fire Resistance"], out: [1, 3] },
    3: { name: "Example Keystone", kind: "keystone", x: 200, y: 0,
      stats: [], out: [2, 4] },
    4: { name: "Plain", kind: "normal", x: 300, y: -50, stats: [], out: [3] },
  },
};

test("computeTreeDiff: no user PoB means buildOnly, no verdict", () => {
  for (const userNodes of [null, undefined]) {
    const diff = computeTreeDiff([1, 2, 3], userNodes);
    assert.equal(diff.hasUser, false);
    assert.deepEqual([...diff.buildOnly].sort(), [1, 2, 3]);
    assert.equal(diff.matched.size, 0);
    assert.equal(diff.missing.size, 0);
    assert.equal(diff.extra.size, 0);
    assert.deepEqual(diff.counts,
      { build: 3, matched: 0, missing: 0, extra: 0 });
  }
});

test("computeTreeDiff: matched/missing/extra classification and counts", () => {
  const diff = computeTreeDiff([1, 2, 3], [2, 3, 4]);
  assert.equal(diff.hasUser, true);
  assert.deepEqual([...diff.matched].sort(), [2, 3]);
  assert.deepEqual([...diff.missing], [1]);
  assert.deepEqual([...diff.extra], [4]);
  assert.deepEqual(diff.counts,
    { build: 3, matched: 2, missing: 1, extra: 1 });
  // Set input and empty user allocation are both valid imports.
  const fromSet = computeTreeDiff(new Set([1, 2]), new Set([2]));
  assert.deepEqual([...fromSet.matched], [2]);
  assert.deepEqual([...fromSet.missing], [1]);
  const emptyUser = computeTreeDiff([1, 2], []);
  assert.equal(emptyUser.hasUser, true);
  assert.deepEqual(emptyUser.counts,
    { build: 2, matched: 0, missing: 2, extra: 0 });
});

test("computeTreeDiff: ignores null/NaN/non-integer ids", () => {
  const diff = computeTreeDiff(
    [1, null, Number.NaN, 2.5, "3", undefined, 2, 2],
    [2, null, Number.POSITIVE_INFINITY, 3.5, "4", 5]);
  assert.deepEqual([...diff.matched], [2]);
  assert.deepEqual([...diff.missing], [1]);
  assert.deepEqual([...diff.extra], [5]);
  assert.deepEqual(diff.counts,
    { build: 2, matched: 1, missing: 1, extra: 1 });
});

test("worldToScreen/screenToWorld round-trip within 1e-9", () => {
  const viewport = { width: 768, height: 900 };
  for (const camera of [
    { cx: 0, cy: 0, zoom: 1 },
    { cx: -4321.5, cy: 6789.25, zoom: 0.037 },
    { cx: 100, cy: -100, zoom: 2 },
    { cx: 12345, cy: -9876, zoom: 0.002 },
  ]) {
    for (const [x, y] of [[0, 0], [100, -50], [-9999, 8888]]) {
      const screen = worldToScreen(x, y, camera, viewport);
      const back = screenToWorld(screen.x, screen.y, camera, viewport);
      assert.ok(Math.abs(back.x - x) < 1e-9, `x drift ${back.x - x}`);
      assert.ok(Math.abs(back.y - y) < 1e-9, `y drift ${back.y - y}`);
    }
  }
  // Camera centre maps to viewport centre.
  const centre = worldToScreen(50, 60, { cx: 50, cy: 60, zoom: 0.5 },
    { width: 800, height: 600 });
  assert.deepEqual(centre, { x: 400, y: 300 });
});

test("computeBounds: focus subset wins, falls back to all, null when empty", () => {
  const focused = computeBounds(FIXTURE.nodes, [2, 3]);
  assert.deepEqual(focused, {
    minX: 100, maxX: 200, minY: 0, maxY: 0,
    width: 100, height: 0, cx: 150, cy: 0,
  });
  const all = computeBounds(FIXTURE.nodes, []);
  assert.equal(all.minX, 0);
  assert.equal(all.maxX, 300);
  assert.equal(all.minY, -50);
  assert.equal(all.maxY, 0);
  // Focus ids absent from the map fall back to all nodes.
  assert.deepEqual(computeBounds(FIXTURE.nodes, [999]), all);
  assert.equal(computeBounds({}, null), null);
  assert.equal(computeBounds(null, [1]), null);
  assert.equal(computeBounds({ 9: { x: Number.NaN, y: 0 } }, null), null);
});

test("hitTestNode: closest within radius, null outside, keystone floor", () => {
  const camera = { cx: 100, cy: 0, zoom: 1 };
  const viewport = { width: 800, height: 600 };
  // Node 2 sits at screen (400, 300).
  assert.equal(hitTestNode(402, 301, FIXTURE.nodes, camera, viewport, 10).id, 2);
  assert.equal(hitTestNode(0, 0, FIXTURE.nodes, camera, viewport, 10), null);
  // Node 3 (keystone) at (500, 300): 30px away still hits via its larger
  // drawn radius even with a 5px caller radius.
  assert.equal(hitTestNode(530, 300, FIXTURE.nodes, camera, viewport, 5).id, 3);
  // Closest wins when two nodes are inside the radius.
  assert.equal(hitTestNode(460, 300, FIXTURE.nodes, camera, viewport, 80).id, 3);
  const hit = hitTestNode(400, 300, FIXTURE.nodes, camera, viewport, 10);
  assert.equal(hit.node.name, "Example Notable");
});

function mockContext() {
  const calls = { arc: 0, stroke: 0, fill: 0, clearRect: 0, lineTo: 0 };
  return {
    calls,
    fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1,
    clearRect() { calls.clearRect += 1; },
    beginPath() {},
    moveTo() {},
    lineTo() { calls.lineTo += 1; },
    arc() { calls.arc += 1; },
    fill() { calls.fill += 1; },
    stroke() { calls.stroke += 1; },
    save() {},
    restore() {},
    setTransform() {},
  };
}

test("drawTree: mock context, no-user and diff modes, no throw", () => {
  const camera = { cx: 150, cy: 0, zoom: 1 };
  const viewport = { width: 800, height: 600 };
  const noUser = mockContext();
  drawTree(noUser, FIXTURE, computeTreeDiff([1, 2, 3], null),
    camera, viewport, null);
  assert.ok(noUser.calls.arc >= 4, "all fixture nodes drawn");
  assert.ok(noUser.calls.lineTo >= 3, "edges drawn");
  assert.equal(noUser.calls.clearRect, 1);

  const withDiff = mockContext();
  drawTree(withDiff, FIXTURE, computeTreeDiff([1, 2, 3], [2, 3, 4]),
    camera, viewport, 3);
  assert.ok(withDiff.calls.arc >= 5, "nodes plus keystone/hover rings");
  assert.ok(withDiff.calls.stroke > 0);

  // Degenerate inputs never throw.
  drawTree(mockContext(), null, null, camera, viewport, null);
  drawTree(mockContext(), { nodes: {} }, null, camera, viewport, null);
  drawTree(null, FIXTURE, null, camera, viewport, null);
});

test("isAscendancyBridgeEdge: skips start-to-start and long bridge links", () => {
  const classStart = { kind: "start", x: 0, y: 0 };
  const ascStart = { kind: "start", x: 0, y: 15500 };
  const nearAsc = { kind: "ascendancy", x: 0, y: 15700 };
  const mainNode = { kind: "normal", x: 100, y: 100 };
  assert.equal(isAscendancyBridgeEdge(classStart, ascStart), true);
  assert.equal(isAscendancyBridgeEdge(nearAsc, mainNode), true);
  assert.equal(isAscendancyBridgeEdge(ascStart, nearAsc), false);
  assert.equal(isAscendancyBridgeEdge(classStart, mainNode), false);

  const bridgeFixture = {
    nodes: {
      1: { name: "DUELIST", kind: "start", x: 0, y: 0, out: [2, 3] },
      2: { name: "Tactician", kind: "start", x: 0, y: 15500, out: [1] },
      3: { name: "Near", kind: "normal", x: 100, y: 0, out: [1] },
    },
  };
  const ctx = mockContext();
  drawTree(ctx, bridgeFixture, computeTreeDiff([1, 2, 3], null),
    { cx: 50, cy: 0, zoom: 1 }, { width: 800, height: 600 }, null);
  assert.equal(ctx.calls.lineTo, 1, "only the non-bridge edge is drawn");
});

test("static checks: zero deps, no innerHTML use, placeholder removed", () => {
  const canvas = read("site/tree-canvas.js");
  const app = read("site/app.js");
  const styles = read("site/styles.css");
  for (const [label, source] of [["tree-canvas.js", canvas], ["app.js", app]]) {
    assert.ok(!/from\s+["']node:/.test(source), `${label}: no node:* imports`);
    assert.ok(!/\.innerHTML\b/.test(source), `${label}: innerHTML must not be used`);
    assert.ok(!/https?:\/\//.test(source.replace(/\/\/[^\n]*/g, "")),
      `${label}: no external CDN URLs`);
  }
  assert.ok(!app.includes("互動式天賦樹畫布將於 M3 提供。"),
    "M3 placeholder removed");
  assert.ok(app.includes('from "./tree-canvas.js"'), "app imports tree canvas");
  assert.ok(app.includes('fetchJsonOrNull("./data/tree.json")'),
    "tree.json loaded optionally");
  assert.ok(app.includes("尚未載入天賦樹座標檔 data/tree.json"),
    "fallback notice present");
  for (const selector of [".tree-canvas-wrap", ".tree-toolbar",
    ".tree-legend", ".tree-canvas", ".tree-tooltip"]) {
    assert.ok(styles.includes(selector), `styles define ${selector}`);
  }
  for (const label of ["+ 放大", "- 縮小", "重置視角", "聚焦流派",
    "已點", "漏點", "多點", "流派節點"]) {
    assert.ok(canvas.includes(label), `canvas UI label ${label}`);
  }
});

test("build_tree_json.py: orbit math, kinds, filtering, MIT license", (t) => {
  const upstream = {
    patch: "0.4.0",
    constants: { orbitRadii: [0, 100], skillsPerOrbit: [1, 4] },
    groups: { 1: { x: 1000, y: 2000 } },
    nodes: {
      10: { skill: 10, name: "Top", group: 1, orbit: 1, orbitIndex: 0,
        out: [11] },
      11: { skill: 11, name: "Right Notable", isNotable: true, group: 1,
        orbit: 1, orbitIndex: 1, stats: ["+10% to Fire Resistance"],
        out: [10, 12] },
      12: { skill: 12, name: "Key", isKeystone: true, x: 5, y: 6, out: [] },
      13: { skill: 13, name: "Proxy", isProxy: true, x: 0, y: 0, out: [] },
      14: { skill: 14, name: "", group: 99, orbit: 0, orbitIndex: 0, out: [] },
      15: { skill: 15, name: "Socket", isJewelSocket: true, group: 1,
        orbit: 0, orbitIndex: 0, out: [] },
      16: { skill: 16, name: "Asc", ascendancyName: "Spirit Walker",
        group: 1, orbit: 1, orbitIndex: 2, out: [] },
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "tree-json-"));
  const input = join(dir, "upstream.json");
  const out = join(dir, "data", "tree.json");
  writeFileSync(input, JSON.stringify(upstream), "utf8");
  const script = join(repoRoot, "scripts", "build_tree_json.py");
  let result = spawnSync("python3", [script, "--input", input, "--out", out],
    { encoding: "utf8" });
  if (result.error?.code === "ENOENT") {
    result = spawnSync("python", [script, "--input", input, "--out", out],
      { encoding: "utf8" });
  }
  if (result.error?.code === "ENOENT") {
    t.skip("python not available");
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  const tree = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(tree.patch, "0.4.0");
  assert.equal(tree.license,
    "MIT (PathOfBuildingCommunity/PathOfBuilding-PoE2)");
  assert.deepEqual(Object.keys(tree.nodes), ["10", "11", "12", "15", "16"]);
  // orbitIndex 0 = top of orbit; 1 of 4 = right; 2 of 4 = bottom.
  assert.deepEqual([tree.nodes["10"].x, tree.nodes["10"].y], [1000, 1900]);
  assert.deepEqual([tree.nodes["11"].x, tree.nodes["11"].y], [1100, 2000]);
  assert.deepEqual([tree.nodes["16"].x, tree.nodes["16"].y], [1000, 2100]);
  assert.equal(tree.nodes["11"].kind, "notable");
  assert.equal(tree.nodes["12"].kind, "keystone");
  assert.deepEqual([tree.nodes["12"].x, tree.nodes["12"].y], [5, 6]);
  assert.equal(tree.nodes["15"].kind, "socket");
  assert.equal(tree.nodes["16"].kind, "ascendancy");
  assert.deepEqual(tree.nodes["11"].out, [10, 12]);
});

test("build_tree_json.py: PoB2 1.0 1-based groups, connections, classesStart, isOnlyImage", (t) => {
  const upstream = {
    constants: { orbitRadii: [0, 100], skillsPerOrbit: [1, 4] },
    groups: [
      { x: 500, y: 600, nodes: [100, 101] },
      null,
    ],
    nodes: {
      100: {
        skill: 100, name: "HUNTRESS", group: 1, orbit: 0, orbitIndex: 0,
        classesStart: ["Huntress"], connections: [{ id: 101, orbit: 0 }],
      },
      101: {
        skill: 101, name: "Test Notable", isNotable: true, group: 1,
        orbit: 1, orbitIndex: 1, stats: ["+10% Damage"],
        connections: [{ id: 100, orbit: 0 }],
      },
      102: {
        skill: 102, name: "Deco", isOnlyImage: true, group: 1,
        orbit: 0, orbitIndex: 0,
      },
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "tree-pob2-"));
  const input = join(dir, "upstream.json");
  const out = join(dir, "tree.json");
  writeFileSync(input, JSON.stringify(upstream), "utf8");
  const script = join(repoRoot, "scripts", "build_tree_json.py");
  let result = spawnSync("python3", [script, "--input", input, "--out", out, "--patch", "1.0"],
    { encoding: "utf8" });
  if (result.error?.code === "ENOENT") {
    result = spawnSync("python", [script, "--input", input, "--out", out, "--patch", "1.0"],
      { encoding: "utf8" });
  }
  if (result.error?.code === "ENOENT") {
    t.skip("python not available");
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  const tree = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(tree.patch, "1.0");
  assert.deepEqual(Object.keys(tree.nodes), ["100", "101"]);
  assert.equal(tree.nodes["100"].kind, "start");
  assert.deepEqual([tree.nodes["100"].x, tree.nodes["100"].y], [500, 600]);
  assert.deepEqual(tree.nodes["100"].out, [101]);
  assert.deepEqual([tree.nodes["101"].x, tree.nodes["101"].y], [600, 600]);
  assert.deepEqual(tree.nodes["101"].out, [100]);
});
