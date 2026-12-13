import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "../../scripts/release/android-keystore.sh");

// Copies the script into a scratch repo layout, so it writes into a scratch
// src-tauri/gen/android rather than the real one.
const scratchRepo = () => {
  const root = mkdtempSync(join(tmpdir(), "android-keystore-"));
  mkdirSync(join(root, "scripts/release"), { recursive: true });
  mkdirSync(join(root, "src-tauri/gen/android"), { recursive: true });
  cpSync(SCRIPT, join(root, "scripts/release/android-keystore.sh"));
  return { root, android: join(root, "src-tauri/gen/android") };
};

const run = (root: string, env: Record<string, string>) =>
  spawnSync("bash", [join(root, "scripts/release/android-keystore.sh")], {
    env: { PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
  });

const keystore = Buffer.from([0x30, 0x82, 0x0a, 0x00, 0xff, 0x10]);
const secrets = {
  ANDROID_KEYSTORE_BASE64: keystore.toString("base64"),
  ANDROID_KEYSTORE_PASSWORD: "s3cret pass",
  ANDROID_KEY_ALIAS: "upload",
};

describe("android-keystore.sh", () => {
  it("writes the upload keystore and the properties the release build signs with", () => {
    const { root, android } = scratchRepo();
    const r = run(root, secrets);

    expect(r.status).toBe(0);
    expect(readFileSync(join(android, "upload.jks"))).toEqual(keystore);
    expect(readFileSync(join(android, "keystore.properties"), "utf8")).toBe(
      [
        `storeFile=${join(android, "upload.jks")}`,
        "storePassword=s3cret pass",
        "keyAlias=upload",
        "keyPassword=s3cret pass",
        "",
      ].join("\n"),
    );
  });

  it("keeps both files readable by the owner only", () => {
    const { root, android } = scratchRepo();
    run(root, secrets);

    expect(statSync(join(android, "upload.jks")).mode & 0o077).toBe(0);
    expect(statSync(join(android, "keystore.properties")).mode & 0o077).toBe(0);
  });

  it("fails and writes nothing when a secret is missing", () => {
    const { root, android } = scratchRepo();
    const { ANDROID_KEY_ALIAS: _, ...partial } = secrets;
    const r = run(root, partial);

    expect(r.status).not.toBe(0);
    expect(existsSync(join(android, "keystore.properties"))).toBe(false);
    expect(existsSync(join(android, "upload.jks"))).toBe(false);
  });
});
