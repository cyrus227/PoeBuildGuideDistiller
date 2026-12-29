// Node stdlib smoke + helper tests for the Variant B frontend (M2B).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  escapeHtml, isSafeHttpUrl, parseBuildSlug, formatPriceDisplay,
  buildEntityMapFromBuilds,
} from "../site/app.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(repoRoot, path), "utf8").replaceAll("\r\n", "\n");

test("escapeHtml escapes all special characters", () => {
  assert.equal(
    escapeHtml('<img src=x onerror="alert(1)">'),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(escapeHtml("a & b's"), "a &amp; b&#39;s");
  assert.equal(escapeHtml(null), "");
});

test("isSafeHttpUrl only allows http/https", () => {
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,<script>1</script>"), false);
  assert.equal(isSafeHttpUrl("//example.com/path"), false);
  assert.equal(isSafeHttpUrl(""), false);
  assert.equal(isSafeHttpUrl(null), false);
  assert.equal(isSafeHttpUrl("https://poe2db.tw/us/Test"), true);
  assert.equal(isSafeHttpUrl("http://example.com"), true);
});

test("parseBuildSlug validates the slug pattern", () => {
  assert.equal(parseBuildSlug("?slug=../etc/passwd"), null);
  assert.equal(parseBuildSlug("?slug=spirit-walker-zekoa"), "spirit-walker-zekoa");
  assert.equal(parseBuildSlug("?slug="), null);
  assert.equal(parseBuildSlug(""), null);
  assert.equal(parseBuildSlug("?other=1"), null);
  assert.equal(parseBuildSlug(null), null);
});

test("formatPriceDisplay renders ? for null and ! when stale, never 0", () => {
  const missing = formatPriceDisplay(
    { value: null, currency: "divine", source: "build", stale: false });
  assert.ok(missing.includes("?"));
  assert.ok(!missing.includes("0"));
  const stale = formatPriceDisplay(
    { value: 2, currency: "divine", source: "build", stale: true });
  assert.ok(stale.includes("!"));
  assert.ok(stale.includes("2 divine"));
  const fresh = formatPriceDisplay(
    { value: 0, currency: "exalted", source: "ninja", stale: false });
  assert.ok(fresh.startsWith("0 exalted"));
  assert.ok(!fresh.includes("!"));
});

test("buildEntityMapFromBuilds maps entities to build slugs", () => {
  const entities = [{
    id: "unique:zekoa", name: "Zekoa", name_zh: null, kind: "unique",
    poe2db_slug: null, icon: null, poe_ninja_name: null, pob_node_id: null,
  }];
  const builds = [
    { slug: "build-a", gear: [{ item: "[[Zekoa]]" }], note: "[[Unknown]]" },
    { slug: "build-b", skills: [{ gem: "[[unique:Zekoa]]" }] },
    { slug: "build-c", gear: [{ item: "plain text" }] },
  ];
  const map = buildEntityMapFromBuilds(builds, entities);
  assert.deepEqual(map.get("unique:zekoa"), ["build-a", "build-b"]);
  assert.equal(map.size, 1);
});

test("styles.css defines design tokens, font tiers and 680px breakpoint", () => {
  const css = read("site/styles.css");
  for (const token of ["--bg", "--surface", "--surface-2", "--surface-3",
    "--border", "--border-hi", "--text", "--text-muted", "--text-dim",
    "--gold", "--cyan", "--ok", "--warn", "--bad",
    "--fire", "--cold", "--light", "--chaos"]) {
    assert.ok(css.includes(`${token}:`), `missing ${token}`);
  }
  for (const tier of [".fs-sm", ".fs-md", ".fs-lg"]) {
    assert.ok(css.includes(tier), `missing ${tier}`);
  }
  assert.ok(css.includes("13px") && css.includes("14px") && css.includes("16px"));
  assert.ok(css.includes("@media (max-width: 680px)"));
  assert.ok(css.includes("grid-template-columns: 168px minmax(0, 1fr)"));
  assert.ok(css.includes("tabular-nums"));
  assert.ok(css.includes("prefers-reduced-motion"));
  assert.ok(css.includes(":focus-visible"));
});

test("HTML shells load local assets only, with page markers and panes", () => {
  const index = read("site/index.html");
  const build = read("site/build.html");
  for (const html of [index, build]) {
    assert.ok(html.includes('href="./styles.css"'));
    assert.ok(html.includes('<script type="module" src="./app.js"></script>'));
    assert.ok(!/https?:\/\//.test(html), "external CDN URL found");
  }
  assert.ok(index.includes('data-page="catalog"'));
  assert.ok(build.includes('data-page="detail"'));
  for (const pane of ["overview", "gear", "tree", "audit"]) {
    assert.ok(build.includes(`data-pane="${pane}"`), `missing pane ${pane}`);
    assert.ok(build.includes(`data-pane-panel="${pane}"`), `missing panel ${pane}`);
  }
});

test("app.js imports cleanly in Node without DOM or Node-only imports", () => {
  assert.equal(typeof document, "undefined");
  const source = read("site/app.js");
  assert.ok(!/from\s+["']node:/.test(source));
  assert.ok(!/from\s+["'](fs|path)["']/.test(source));
  assert.ok(source.includes('typeof document !== "undefined"'));
  assert.ok(!/\.innerHTML\b/.test(source), "innerHTML must not be used");
  // poe2db slugs may already be percent-encoded; never double-encode.
  assert.ok(source.includes("https://poe2db.tw/us/${entity.poe2db_slug}"));
  assert.ok(!source.includes("encodeURIComponent(entity.poe2db_slug)"));
});

test("mobile rail does not occlude the mini-HUD", () => {
  const css = read("site/styles.css");
  const mobile = css.slice(css.indexOf("@media (max-width: 680px)"));
  assert.ok(mobile.includes(".mini-hud { position: static; }"));
  assert.ok(mobile.includes(".rail-links, .rail .rail-meta { display: none; }"));
});

test("build_dist.py assembles the frontend into a temp output dir", () => {
  const outDir = mkdtempSync(join(tmpdir(), "poebgd-dist-"));
  try {
    execFileSync("python3", [join(repoRoot, "scripts/build_dist.py"),
      "--out-dir", join(outDir, "_dist")], { cwd: repoRoot, stdio: "pipe" });
    for (const file of ["index.html", "build.html", "styles.css", "app.js",
      "lib/build-model.js", "lib/trade.js", "lib/storage.js",
      "data/meta.json", "data/entities.json", "data/builds/index.json"]) {
      assert.ok(existsSync(join(outDir, "_dist", file)), `missing _dist/${file}`);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
