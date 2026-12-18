import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { mergePages } from "./merge-pages.mjs";

const write = (root, rel, text) => {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "merge-pages-"));
  const site = join(root, "site");
  const app = join(root, "app");
  const out = join(root, "out");
  write(site, "index.html", "site home");
  write(site, "404.html", "site 404");
  write(site, "docs/intro/index.html", "docs");
  write(app, "index.html", "app shell");
  write(app, "assets/index-abc.js", "js");
  write(app, "wiki/index.html", "wiki");
  return { site, app, out };
};

test("puts the site at the root and the app under _app/", () => {
  const { site, app, out } = fixture();
  mergePages({ siteDir: site, appDir: app, outDir: out });
  assert.equal(readFileSync(join(out, "index.html"), "utf8"), "site home");
  assert.equal(
    readFileSync(join(out, "docs/intro/index.html"), "utf8"),
    "docs",
  );
  assert.equal(readFileSync(join(out, "_app/index.html"), "utf8"), "app shell");
  assert.equal(
    readFileSync(join(out, "_app/assets/index-abc.js"), "utf8"),
    "js",
  );
  assert.equal(readFileSync(join(out, "_app/wiki/index.html"), "utf8"), "wiki");
});

test("clears a previous output", () => {
  const { site, app, out } = fixture();
  write(out, "stale.txt", "old");
  mergePages({ siteDir: site, appDir: app, outDir: out });
  assert.equal(existsSync(join(out, "stale.txt")), false);
});

test("fails when the app would overwrite a site file", () => {
  const { site, app, out } = fixture();
  write(site, "_app/index.html", "site file");
  assert.throws(
    () => mergePages({ siteDir: site, appDir: app, outDir: out }),
    /_app\/index\.html/,
  );
});

test("fails when an input folder is missing", () => {
  const { site, out } = fixture();
  assert.throws(
    () =>
      mergePages({ siteDir: site, appDir: join(site, "nope"), outDir: out }),
    /nope/,
  );
});
