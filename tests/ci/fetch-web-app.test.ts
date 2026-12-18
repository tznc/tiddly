import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "../../scripts/release/fetch-web-app.sh");

// A stand-in for the gh CLI: answers the two calls the script makes from
// FAKE_* variables, and records each call.
const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls"
case "$1 $2" in
  "api repos/tznc/tiddly/releases/latest")
    if [ -n "$FAKE_ERROR" ]; then echo "gh: $FAKE_ERROR" >&2; exit 1; fi
    if [ -z "$FAKE_TAG" ]; then echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi
    echo "$FAKE_TAG"; [ -n "$FAKE_ASSET" ] && echo "$FAKE_ASSET"; echo "tiddly_x.dmg" ;;
  "release download")
    dir=$(echo "$*" | sed -n 's/.*--dir \\([^ ]*\\).*/\\1/p')
    if [ -n "$FAKE_DOWNLOAD_ERROR" ]; then echo "$FAKE_DOWNLOAD_ERROR" >&2; exit 1; fi
    mkdir -p "$FAKE_DIR/src/core" && echo "<html>app</html>" > "$FAKE_DIR/src/index.html" && echo wasm > "$FAKE_DIR/src/core/tiddly_web_core_bg.wasm"
    tar -czf "$dir/$FAKE_ASSET" -C "$FAKE_DIR/src" . ;;
  *) echo "unexpected: $*" >&2; exit 3 ;;
esac
`;

const run = (env: { tag?: string; asset?: string; error?: string; downloadError?: string }) => {
  const dir = mkdtempSync(join(tmpdir(), "fetch-web-app-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gh"), FAKE_GH);
  chmodSync(join(dir, "bin", "gh"), 0o755);
  const out = join(dir, "out");
  const r = spawnSync("bash", [SCRIPT, "tznc/tiddly", out], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      FAKE_DIR: dir,
      FAKE_TAG: env.tag ?? "",
      FAKE_ASSET: env.asset ?? "",
      FAKE_ERROR: env.error ?? "",
      FAKE_DOWNLOAD_ERROR: env.downloadError ?? "",
    },
  });
  const calls = existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "";
  return { ...r, out, calls };
};

describe("fetch-web-app.sh", () => {
  it("extracts the web app from the latest published release", () => {
    const r = run({ tag: "v0.3.0", asset: "tiddly-web_0.3.0.tar.gz" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("v0.3.0");
    expect(readFileSync(join(r.out, "index.html"), "utf8")).toContain("app");
    expect(existsSync(join(r.out, "core", "tiddly_web_core_bg.wasm"))).toBe(true);
    expect(r.calls).toContain("release download v0.3.0 --repo tznc/tiddly --pattern tiddly-web_0.3.0.tar.gz");
  });

  it("bundles nothing when no release is published", () => {
    const r = run({});
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(existsSync(r.out)).toBe(false);
    expect(r.stderr).toContain("no published release");
  });

  it("bundles nothing when the latest release has no web app", () => {
    const r = run({ tag: "v0.2.0" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(existsSync(r.out)).toBe(false);
    expect(r.stderr).toContain("v0.2.0 has no web app");
  });

  it("fails on other API errors, so a deploy never drops the app by accident", () => {
    const r = run({ error: "HTTP 502: Bad Gateway" });
    expect(r.status).not.toBe(0);
    expect(existsSync(r.out)).toBe(false);
  });

  it("fails when the web app is attached but its download fails", () => {
    const r = run({ tag: "v0.3.0", asset: "tiddly-web_0.3.0.tar.gz", downloadError: "connection reset" });
    expect(r.status).not.toBe(0);
    expect(existsSync(r.out)).toBe(false);
  });

  it("fails without a repository and output directory", () => {
    expect(spawnSync("bash", [SCRIPT], { encoding: "utf8" }).status).toBe(2);
  });
});
