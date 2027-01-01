import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("npm run build:wiki writes the wiki iframe to the given folder", () => {
  const out = mkdtempSync(join(tmpdir(), "build-wiki-"));
  try {
    execFileSync("npm", ["run", "-s", "build:wiki", "--", out], {
      stdio: "inherit",
    });
    const html = readFileSync(join(out, "index.html"), "utf8");
    assert.match(html, /\$:\/plugins\/tiddly-app-shell\/widgets/);
    // A built-in tiddler or setting with a title from before the rename to `tiddly-app-`.
    assert.deepEqual(html.match(/\$:\/plugins\/tiddly-(?!app-)[a-z-]+\/[\w/.-]*/g), null);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("TIDDLY_MINIFY_WIKI=1 keeps the wiki iframe under 25 MiB", () => {
  const out = mkdtempSync(join(tmpdir(), "build-wiki-min-"));
  try {
    execFileSync("npm", ["run", "-s", "build:wiki", "--", out], {
      stdio: "inherit",
      env: { ...process.env, TIDDLY_MINIFY_WIKI: "1" },
    });
    const { size } = statSync(join(out, "index.html"));
    assert.ok(size < 25 * 1024 * 1024, `index.html is ${size} bytes`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
