import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const script = path.join(import.meta.dirname, "apt-install.sh");

const installAfterStalls = (stalls) => {
  const bin = mkdtempSync(path.join(tmpdir(), "apt-install-"));
  const log = path.join(bin, "log");
  const stub = (name, body) => {
    writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  stub("sudo", 'exec env "$@"');
  stub(
    "apt-get",
    `echo "$*" >> ${log}
if [[ "$*" == *--download-only* ]] && (( $(grep -c -- --download-only ${log}) <= ${stalls} )); then sleep 60; fi`,
  );
  const { status } = spawnSync(script, ["patchelf", "xvfb"], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, APT_TIME_LIMIT: "1" },
    timeout: 30_000,
  });
  const calls = readFileSync(log, "utf8").trim().split("\n");
  return {
    status,
    downloads: calls.filter((call) => call.includes("--download-only")).length,
    installs: calls.filter((call) => call.includes("--no-download") && call.endsWith("patchelf xvfb")).length,
  };
};

test("installs the packages after one download", () => {
  assert.deepEqual(installAfterStalls(0), { status: 0, downloads: 1, installs: 1 });
});

test("cuts off a stalled download and tries again", () => {
  assert.deepEqual(installAfterStalls(2), { status: 0, downloads: 3, installs: 1 });
});

test("fails after four stalled downloads", () => {
  assert.deepEqual(installAfterStalls(9), { status: 1, downloads: 4, installs: 0 });
});
