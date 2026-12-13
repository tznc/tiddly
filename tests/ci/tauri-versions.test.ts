import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// `tauri build` refuses to run when a Rust crate and its npm package differ in
// major or minor version, so a mismatch here breaks every release build.
const root = join(import.meta.dirname, "../..");

const npmVersion = (name: string): string => {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  return lock.packages[`node_modules/${name}`].version;
};

const crateVersion = (name: string): string => {
  const lock = readFileSync(join(root, "src-tauri/Cargo.lock"), "utf8");
  const match = lock.match(new RegExp(`\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`));
  if (!match?.[1]) throw new Error(`${name} is not in Cargo.lock`);
  return match[1];
};

const minor = (version: string) => version.split(".").slice(0, 2).join(".");

describe("Tauri crate and npm package versions", () => {
  it.each([
    ["tauri", "@tauri-apps/api"],
    ["tauri-plugin-opener", "@tauri-apps/plugin-opener"],
  ])("%s matches %s on major and minor", (crate, pkg) => {
    expect(minor(crateVersion(crate))).toBe(minor(npmVersion(pkg)));
  });
});
