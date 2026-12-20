import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("npm run build:app-css compiles the app's Tailwind CSS to one file", () => {
  const dir = mkdtempSync(join(tmpdir(), "build-app-css-"));
  const out = join(dir, "app.css");
  try {
    execFileSync("npm", ["run", "-s", "build:app-css", "--", out], { stdio: "inherit" });
    const css = readFileSync(out, "utf8");
    assert.doesNotMatch(css, /@import "tailwindcss"/);
    assert.match(css, /tailwindcss v4/);
    assert.match(css, /\.bg-card\b/);
    // The site's CSS is in cascade layers (Docusaurus future.v4). Unlayered,
    // the app's CSS wins over it whichever stylesheet loads first.
    assert.doesNotMatch(css, /@layer\b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
