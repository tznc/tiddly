import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
    assert.match(html, /\$:\/plugins\/tiddly-shell\/widgets/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
