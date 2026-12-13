import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildGallery, normalizeManifest, renderGallery } from "./gallery.mjs";

test("normalizes the app-qa manifest (name, expectations)", () => {
  const shot = normalizeManifest({ name: "trash-01-empty", expectations: ["The list is empty."] });
  assert.deepEqual(shot, {
    file: "trash-01-empty.png",
    title: "trash-01-empty",
    checks: ["The list is empty."],
    issue: undefined,
  });
});

test("normalizes the treq manifest (file, title, what_to_check, issue)", () => {
  const shot = normalizeManifest({
    file: "home-01-hero-dark.png",
    title: "Home hero",
    what_to_check: ["The h1 is on two lines."],
    issue: "The button wraps at 390",
  });
  assert.equal(shot.file, "home-01-hero-dark.png");
  assert.equal(shot.title, "Home hero");
  assert.deepEqual(shot.checks, ["The h1 is on two lines."]);
  assert.equal(shot.issue, "The button wraps at 390");
});

test("renders an artifact page that escapes manifest text", () => {
  const html = renderGallery({
    title: "QA <run>",
    shots: [normalizeManifest({ name: "a", expectations: ['Shows "<b>" & co'] })],
  });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<title>QA &lt;run&gt;<\/title>/);
  assert.match(html, /<meta name="claude:search"/);
  assert.match(html, /<img src="a\.png"/);
  assert.match(html, /Shows &quot;&lt;b&gt;&quot; &amp; co/);
  assert.doesNotMatch(html, /<b>/);
});

test("flags a shot that carries an issue", () => {
  const html = renderGallery({
    title: "QA",
    shots: [normalizeManifest({ name: "a", expectations: ["x"], issue: "Clipped" })],
  });
  assert.match(html, /class="issue"[^>]*>Clipped</);
});

test("builds index.html and copies each png into the out folder", () => {
  const shots = mkdtempSync(join(tmpdir(), "qa-shots-"));
  const out = mkdtempSync(join(tmpdir(), "qa-out-"));
  writeFileSync(join(shots, "b.png"), "png-b");
  writeFileSync(join(shots, "b.json"), JSON.stringify({ name: "b", expectations: ["second"] }));
  writeFileSync(join(shots, "a.png"), "png-a");
  writeFileSync(join(shots, "a.json"), JSON.stringify({ name: "a", expectations: ["first"] }));
  writeFileSync(join(shots, "app.css"), "not a manifest");

  const files = buildGallery({ shotsDir: shots, outDir: out, title: "Run" });

  assert.deepEqual(files, ["index.html", "a.png", "b.png"]);
  assert.equal(readFileSync(join(out, "a.png"), "utf8"), "png-a");
  const html = readFileSync(join(out, "index.html"), "utf8");
  assert.ok(html.indexOf("a.png") < html.indexOf("b.png"), "shots are sorted by name");
});

test("skips a manifest whose png is missing", () => {
  const shots = mkdtempSync(join(tmpdir(), "qa-shots-"));
  const out = mkdtempSync(join(tmpdir(), "qa-out-"));
  writeFileSync(join(shots, "gone.json"), JSON.stringify({ name: "gone", expectations: ["x"] }));
  const files = buildGallery({ shotsDir: shots, outDir: out, title: "Run" });
  assert.deepEqual(files, ["index.html"]);
  assert.equal(existsSync(join(out, "gone.png")), false);
});
