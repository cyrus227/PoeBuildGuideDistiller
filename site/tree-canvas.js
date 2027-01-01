// Interactive passive skill tree canvas (M3C). Zero-build ES module, zero
// dependencies. Pure geometry/diff helpers are Node-testable; the DOM
// controller (mountTreeCanvas) only runs in the browser. All DOM text goes
// through createElement/textContent.
//
// Coordinate contract (data/tree.json, produced by
// scripts/build_tree_json.py from MIT PathOfBuildingCommunity/
// PathOfBuilding-PoE2 tree data):
//   { patch, license, nodes: { "<id>": { name, kind, x, y, stats, out } } }
// kind: normal | notable | keystone | mastery | socket | start | ascendancy
// World +y maps to screen +y (tree data is already screen-oriented).

export const MIN_ZOOM = 0.002;
export const MAX_ZOOM = 2;

// Canvas cannot read CSS custom properties without a layout read, so these
// mirror the design-system/MASTER.md tokens by value.
const COLORS = {
  edge: "#253047", // --border
  edgeBuild: "#d8a657", // --gold
  edgeMatched: "#4ec98b", // --ok
  edgeMissing: "#e06c75", // --bad
  edgeExtra: "#e5c07b", // --warn
  nodeFill: "#181f2e", // --surface-2
  nodeStroke: "#3a4a6b", // --border-hi
  build: "#d8a657", // --gold
  matched: "#4ec98b", // --ok
  missing: "#e06c75", // --bad
  extra: "#e5c07b", // --warn
  hover: "#e6ecf5", // --text
};

// Node radius in world units, with a minimum screen size so nodes stay
// visible at fit-to-tree zoom.
const KIND_RADIUS = {
  normal: { world: 18, minPx: 2.5 },
  notable: { world: 30, minPx: 4 },
  keystone: { world: 44, minPx: 6 },
  mastery: { world: 34, minPx: 4.5 },
  socket: { world: 28, minPx: 4 },
  start: { world: 36, minPx: 5 },
  ascendancy: { world: 24, minPx: 3.5 },
};

const KIND_LABELS = {
  normal: "一般",
  notable: "Notable",
  keystone: "Keystone",
  mastery: "Mastery",
  socket: "插槽",
  start: "起始",
  ascendancy: "昇華",
};

function normalizeNodeIds(input) {
  const ids = new Set();
  if (input == null || typeof input === "string") return ids;
  if (typeof input[Symbol.iterator] !== "function") return ids;
  for (const value of input) {
    if (Number.isInteger(value)) ids.add(value);
  }
  return ids;
}

// Classify build vs user-allocated node IDs. userNodes null/undefined means
// no PoB imported: everything build-side is buildOnly, no diff verdict.
export function computeTreeDiff(buildNodes, userNodes) {
  const build = normalizeNodeIds(buildNodes);
  if (userNodes == null) {
    return {
      hasUser: false,
      matched: new Set(),
      missing: new Set(),
      extra: new Set(),
      buildOnly: new Set(build),
      counts: { build: build.size, matched: 0, missing: 0, extra: 0 },
    };
  }
  const user = normalizeNodeIds(userNodes);
  const matched = new Set();
  const missing = new Set();
  const extra = new Set();
  for (const id of build) (user.has(id) ? matched : missing).add(id);
  for (const id of user) if (!build.has(id)) extra.add(id);
  return {
    hasUser: true,
    matched,
    missing,
    extra,
    buildOnly: new Set(missing),
    counts: {
      build: build.size,
      matched: matched.size,
      missing: missing.size,
      extra: extra.size,
    },
  };
}

function nodeEntries(nodesMap) {
  if (nodesMap == null) return [];
  if (nodesMap instanceof Map) return [...nodesMap.entries()];
  if (typeof nodesMap === "object") return Object.entries(nodesMap);
  return [];
}

function lookupNode(nodesMap, id) {
  if (nodesMap == null) return undefined;
  if (nodesMap instanceof Map) return nodesMap.get(id) ?? nodesMap.get(String(id));
  return nodesMap[id] ?? nodesMap[String(id)];
}

function isFinitePoint(node) {
  return node != null && Number.isFinite(node.x) && Number.isFinite(node.y);
}

// Bounds over focusNodeIds when at least one focus node exists in the map,
// otherwise over every node. Returns null when no valid node is found.
export function computeBounds(nodesMap, focusNodeIds) {
  let points = [];
  const focus = normalizeNodeIds(focusNodeIds);
  if (focus.size > 0) {
    for (const id of focus) {
      const node = lookupNode(nodesMap, id);
      if (isFinitePoint(node)) points.push(node);
    }
  }
  if (points.length === 0) {
    points = nodeEntries(nodesMap).map(([, node]) => node).filter(isFinitePoint);
  }
  if (points.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of points) {
    if (node.x < minX) minX = node.x;
    if (node.x > maxX) maxX = node.x;
    if (node.y < minY) minY = node.y;
    if (node.y > maxY) maxY = node.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

export function worldToScreen(x, y, camera, viewport) {
  return {
    x: (x - camera.cx) * camera.zoom + viewport.width / 2,
    y: (y - camera.cy) * camera.zoom + viewport.height / 2,
  };
}

export function screenToWorld(sx, sy, camera, viewport) {
  return {
    x: (sx - viewport.width / 2) / camera.zoom + camera.cx,
    y: (sy - viewport.height / 2) / camera.zoom + camera.cy,
  };
}

export function nodeScreenRadius(kind, zoom) {
  const spec = KIND_RADIUS[kind] ?? KIND_RADIUS.normal;
  return Math.max(spec.world * zoom, spec.minPx);
}

// Closest node within the screen-space hit radius. Keystone/notable nodes
// get their larger drawn radius as a floor, so big nodes stay easy to hit
// even when the caller passes a small radiusPx.
export function hitTestNode(sx, sy, nodesMap, camera, viewport, radiusPx) {
  const baseRadius = Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 10;
  let best = null;
  let bestDistance = Infinity;
  for (const [rawId, node] of nodeEntries(nodesMap)) {
    if (!isFinitePoint(node)) continue;
    const id = Number(rawId);
    if (!Number.isInteger(id)) continue;
    const point = worldToScreen(node.x, node.y, camera, viewport);
    const distance = Math.hypot(point.x - sx, point.y - sy);
    const limit = Math.max(baseRadius, nodeScreenRadius(node.kind, camera.zoom) + 2);
    if (distance <= limit && distance < bestDistance) {
      best = { id, node };
      bestDistance = distance;
    }
  }
  return best;
}

function diffStateOf(id, diff) {
  if (diff == null) return "none";
  if (!diff.hasUser) return diff.buildOnly?.has(id) ? "build" : "none";
  if (diff.matched?.has(id)) return "matched";
  if (diff.missing?.has(id)) return "missing";
  if (diff.extra?.has(id)) return "extra";
  return "none";
}

const STATE_COLORS = {
  build: COLORS.build,
  matched: COLORS.matched,
  missing: COLORS.missing,
  extra: COLORS.extra,
};

const ASCENDANCY_BRIDGE_DIST = 4000;

// True for edges that jump between the main passive tree and an ascendancy
// sub-tree (start-to-start class anchors or >4000 world-unit bridge links).
export function isAscendancyBridgeEdge(nodeA, nodeB) {
  if (nodeA == null || nodeB == null) return false;
  if (nodeA.kind === "start" && nodeB.kind === "start") return true;
  if (Number.isFinite(nodeA.x) && Number.isFinite(nodeA.y)
      && Number.isFinite(nodeB.x) && Number.isFinite(nodeB.y)) {
    return Math.hypot(nodeA.x - nodeB.x, nodeA.y - nodeB.y) > ASCENDANCY_BRIDGE_DIST;
  }
  return false;
}

// Draw edges then nodes. Allocated/matched edges are highlighted; missing
// path edges show red, extra-only edges amber, the rest muted. Off-screen
// geometry is culled. Uses only basic 2D context calls.
export function drawTree(ctx, treeData, diff, camera, viewport, hoveredId) {
  if (ctx == null || camera == null || viewport == null) return;
  const nodesMap = treeData?.nodes ?? treeData ?? {};
  const entries = nodeEntries(nodesMap)
    .map(([rawId, node]) => [Number(rawId), node])
    .filter(([id, node]) => Number.isInteger(id) && isFinitePoint(node));
  const byId = new Map(entries);
  const margin = 80;
  const onScreen = (point) => point.x >= -margin && point.y >= -margin
    && point.x <= viewport.width + margin && point.y <= viewport.height + margin;

  ctx.clearRect(0, 0, viewport.width, viewport.height);

  // Edges: each undirected link drawn once (excluding ascendancy bridges).
  const drawnEdges = new Set();
  for (const [id, node] of entries) {
    if (!Array.isArray(node.out)) continue;
    const from = worldToScreen(node.x, node.y, camera, viewport);
    for (const targetId of node.out) {
      if (!Number.isInteger(targetId) || targetId === id) continue;
      const target = byId.get(targetId);
      if (target == null) continue;
      if (isAscendancyBridgeEdge(node, target)) continue;
      const key = id < targetId ? `${id}:${targetId}` : `${targetId}:${id}`;
      if (drawnEdges.has(key)) continue;
      drawnEdges.add(key);
      const to = worldToScreen(target.x, target.y, camera, viewport);
      if (!onScreen(from) && !onScreen(to)) continue;
      const stateA = diffStateOf(id, diff);
      const stateB = diffStateOf(targetId, diff);
      let color = COLORS.edge;
      let width = 1;
      let alpha = 1;
      if (stateA !== "none" && stateA === stateB) {
        color = STATE_COLORS[stateA];
        width = stateA === "missing" ? 1.5 : 2;
        alpha = stateA === "missing" ? 0.55 : 0.9;
      } else if ((stateA === "matched" || stateA === "extra")
          && (stateB === "matched" || stateB === "extra")) {
        // Both endpoints user-allocated, one of them extra.
        color = COLORS.edgeExtra;
        width = 2;
        alpha = 0.9;
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Nodes: unallocated first so highlighted nodes draw on top.
  const ordered = [...entries].sort((a, b) => {
    const rank = (id) => (diffStateOf(id, diff) === "none" ? 0 : 1);
    return rank(a[0]) - rank(b[0]);
  });
  for (const [id, node] of ordered) {
    const point = worldToScreen(node.x, node.y, camera, viewport);
    if (!onScreen(point)) continue;
    const radius = nodeScreenRadius(node.kind, camera.zoom);
    const state = diffStateOf(id, diff);
    const accent = STATE_COLORS[state];
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    if (node.kind === "socket" && state === "none") {
      ctx.strokeStyle = COLORS.nodeStroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = accent ?? COLORS.nodeFill;
      ctx.fill();
      ctx.strokeStyle = accent ?? COLORS.nodeStroke;
      ctx.lineWidth = accent ? 1.5 : 1;
      ctx.stroke();
    }
    if (node.kind === "keystone") {
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius * 1.4, 0, Math.PI * 2);
      ctx.strokeStyle = accent ?? COLORS.nodeStroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (hoveredId != null && id === hoveredId) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius + 5, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.hover;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

function clampZoom(zoom) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function fitCamera(nodesMap, focusNodeIds, viewport) {
  const bounds = computeBounds(nodesMap, focusNodeIds);
  if (bounds == null) return { cx: 0, cy: 0, zoom: 0.05 };
  const padding = 240; // world units of breathing room around the focus
  const zoom = clampZoom(Math.min(
    viewport.width / Math.max(bounds.width + padding, 1),
    viewport.height / Math.max(bounds.height + padding, 1),
  ));
  return { cx: bounds.cx, cy: bounds.cy, zoom };
}

function makeElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const LEGEND_ITEMS = [
  ["matched", "已點", "is-matched"],
  ["missing", "漏點", "is-missing"],
  ["extra", "多點", "is-extra"],
];

const BADGE_BY_STATE = {
  matched: ["已點", "badge badge-ok"],
  missing: ["漏點", "badge badge-bad"],
  extra: ["多點", "badge badge-warn"],
  build: ["流派", "badge badge-gold"],
};

// Mount the interactive canvas into container. options:
// { treeData, buildNodes, userNodes } — userNodes null means no PoB import.
// Returns { destroy() }; callers re-rendering the pane must destroy the
// previous handle so observers/listeners do not leak.
export function mountTreeCanvas(container, options) {
  if (container == null || typeof document === "undefined") {
    return { destroy() {} };
  }
  const treeData = options?.treeData ?? null;
  const nodesMap = treeData?.nodes ?? {};
  const fullBuildNodes = normalizeNodeIds(options?.buildNodes);
  const userNodes = options?.userNodes ?? null;
  const progression = Array.isArray(options?.progression)
    ? options.progression.filter((stage) => stage != null
        && Number.isInteger(stage.level) && Array.isArray(stage.nodes))
    : [];
  let activeBuildNodes = fullBuildNodes;
  let diff = computeTreeDiff(activeBuildNodes, userNodes);

  const wrap = makeElement("div", "tree-canvas-wrap");
  const toolbar = makeElement("div", "tree-toolbar");
  const legend = makeElement("div", "tree-legend");
  const canvas = makeElement("canvas", "tree-canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "互動式天賦樹畫布，可拖曳平移、滾輪縮放");
  const tooltip = makeElement("div", "tree-tooltip");
  tooltip.hidden = true;
  tooltip.setAttribute("role", "tooltip");

  const renderLegend = () => {
    legend.replaceChildren();
    if (diff.hasUser) {
      LEGEND_ITEMS.forEach(([key, label, dotClass], index) => {
        if (index > 0) legend.append(document.createTextNode(" · "));
        const item = makeElement("span", "tree-legend-item");
        item.append(makeElement("span", `tree-legend-dot ${dotClass}`));
        item.append(document.createTextNode(`${label} ${diff.counts[key]}`));
        legend.append(item);
      });
    } else {
      const item = makeElement("span", "tree-legend-item");
      item.append(makeElement("span", "tree-legend-dot is-build"));
      item.append(document.createTextNode(`流派節點 ${diff.counts.build}`));
      legend.append(item);
    }
  };
  renderLegend();

  const buttons = {};
  for (const [key, label] of [["zoomIn", "+ 放大"], ["zoomOut", "- 縮小"],
    ["reset", "重置視角"], ["focus", "聚焦流派"]]) {
    const button = makeElement("button", null, label);
    button.type = "button";
    buttons[key] = button;
    toolbar.append(button);
  }
  wrap.append(toolbar);

  const renderNote = typeof options?.renderNote === "function" ? options.renderNote : null;
  let progNote = null;
  if (progression.length > 0) {
    const progWrap = makeElement("div", "tree-progression");
    const progLabel = makeElement("span", "dim", "進度：");
    progWrap.append(progLabel);
    const progButtons = [];
    const setStage = (stageIndex) => {
      progButtons.forEach((btn, idx) => {
        const active = idx === stageIndex;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      if (stageIndex === progression.length) {
        activeBuildNodes = fullBuildNodes;
        progNote.replaceChildren(
          document.createTextNode(`完整配置 · 共 ${fullBuildNodes.size} 個已配點節點`));
      } else {
        const stage = progression[stageIndex];
        activeBuildNodes = normalizeNodeIds(stage.nodes);
        const noteText = stage.note ?? "";
        const rendered = renderNote ? renderNote(noteText) : document.createTextNode(noteText);
        progNote.replaceChildren(
          document.createTextNode(`Lv ${stage.level}（${activeBuildNodes.size} 點）— `),
          rendered);
      }
      diff = computeTreeDiff(activeBuildNodes, userNodes);
      renderLegend();
      draw();
    };
    progression.forEach((stage, idx) => {
      const btn = makeElement("button", null, `Lv ${stage.level}`);
      btn.type = "button";
      btn.addEventListener("click", () => setStage(idx));
      progButtons.push(btn);
      progWrap.append(btn);
    });
    const fullBtn = makeElement("button", "active", "完整");
    fullBtn.type = "button";
    fullBtn.setAttribute("aria-pressed", "true");
    fullBtn.addEventListener("click", () => setStage(progression.length));
    progButtons.push(fullBtn);
    progWrap.append(fullBtn);
    progNote = makeElement("div", "tree-prog-note muted",
      `完整配置 · 共 ${fullBuildNodes.size} 個已配點節點`);
    wrap.append(progWrap, progNote);
  }
  wrap.append(legend, canvas, tooltip);
  container.append(wrap);

  let viewport = { width: 800, height: 480 };
  let camera = fitCamera(nodesMap, activeBuildNodes, viewport);
  let hoveredId = null;
  let userMoved = false;
  let destroyed = false;

  const draw = () => {
    if (destroyed) return;
    const ctx = canvas.getContext("2d");
    if (ctx == null) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTree(ctx, treeData, diff, camera, viewport, hoveredId);
  };

  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return; // pane hidden; observer refires
    const firstRealSize = viewport.width === 800 && viewport.height === 480
      && (width !== 800 || height !== 480);
    viewport = { width, height };
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (firstRealSize && !userMoved) {
      camera = fitCamera(nodesMap, activeBuildNodes, viewport);
    }
    draw();
  };

  const zoomAt = (sx, sy, factor) => {
    const anchor = screenToWorld(sx, sy, camera, viewport);
    camera = { ...camera, zoom: clampZoom(camera.zoom * factor) };
    camera.cx = anchor.x - (sx - viewport.width / 2) / camera.zoom;
    camera.cy = anchor.y - (sy - viewport.height / 2) / camera.zoom;
    userMoved = true;
    draw();
  };

  buttons.zoomIn.addEventListener("click",
    () => zoomAt(viewport.width / 2, viewport.height / 2, 1.3));
  buttons.zoomOut.addEventListener("click",
    () => zoomAt(viewport.width / 2, viewport.height / 2, 1 / 1.3));
  buttons.reset.addEventListener("click", () => {
    camera = fitCamera(nodesMap, null, viewport);
    userMoved = true;
    draw();
  });
  buttons.focus.addEventListener("click", () => {
    camera = fitCamera(nodesMap, activeBuildNodes, viewport);
    userMoved = true;
    draw();
  });

  const showTooltip = (hit, sx, sy) => {
    const { id, node } = hit;
    tooltip.replaceChildren();
    const title = makeElement("div", "tree-tooltip-name",
      typeof node.name === "string" && node.name !== "" ? node.name : `#${id}`);
    tooltip.append(title);
    const meta = makeElement("div", "tree-tooltip-meta");
    meta.append(makeElement("span", null, KIND_LABELS[node.kind] ?? node.kind ?? "?"));
    const badge = BADGE_BY_STATE[diffStateOf(id, diff)];
    if (badge) {
      meta.append(document.createTextNode(" "));
      meta.append(makeElement("span", badge[1], badge[0]));
    }
    tooltip.append(meta);
    const stats = Array.isArray(node.stats)
      ? node.stats.filter((line) => typeof line === "string" && line !== "") : [];
    if (stats.length > 0) {
      const list = makeElement("ul", "plain tree-tooltip-stats");
      for (const line of stats) list.append(makeElement("li", null, line));
      tooltip.append(list);
    }
    tooltip.hidden = false;
    const maxLeft = Math.max(0, wrap.clientWidth - 292);
    tooltip.style.left = `${Math.min(Math.max(sx + 14, 0), maxLeft)}px`;
    tooltip.style.top = `${Math.max(sy + 14, 0)}px`;
  };
  const hideTooltip = () => {
    tooltip.hidden = true;
    if (hoveredId != null) {
      hoveredId = null;
      draw();
    }
  };

  let drag = null;
  const onPointerDown = (event) => {
    drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event) => {
    const rect = canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (drag != null) {
      camera.cx -= (event.clientX - drag.x) / camera.zoom;
      camera.cy -= (event.clientY - drag.y) / camera.zoom;
      drag = { x: event.clientX, y: event.clientY };
      userMoved = true;
      tooltip.hidden = true;
      draw();
      return;
    }
    const hit = hitTestNode(sx, sy, nodesMap, camera, viewport, 10);
    if (hit == null) {
      hideTooltip();
      return;
    }
    if (hit.id !== hoveredId) {
      hoveredId = hit.id;
      draw();
    }
    showTooltip(hit, sx, sy + canvas.offsetTop);
  };
  const onPointerUp = () => { drag = null; };
  const onWheel = (event) => {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(event.clientX - rect.left, event.clientY - rect.top,
      Math.exp(-event.deltaY * 0.001));
  };
  const onKeyDown = (event) => {
    const step = 60 / camera.zoom;
    if (event.key === "ArrowLeft") camera.cx -= step;
    else if (event.key === "ArrowRight") camera.cx += step;
    else if (event.key === "ArrowUp") camera.cy -= step;
    else if (event.key === "ArrowDown") camera.cy += step;
    else if (event.key === "+" || event.key === "=") {
      zoomAt(viewport.width / 2, viewport.height / 2, 1.3);
      return;
    } else if (event.key === "-") {
      zoomAt(viewport.width / 2, viewport.height / 2, 1 / 1.3);
      return;
    } else return;
    event.preventDefault();
    userMoved = true;
    draw();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("pointerleave", hideTooltip);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("keydown", onKeyDown);

  let observer = null;
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(resize);
    observer.observe(canvas);
  }
  window.addEventListener("resize", resize);
  resize();
  draw();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("pointerleave", hideTooltip);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("keydown", onKeyDown);
      wrap.remove();
    },
  };
}
