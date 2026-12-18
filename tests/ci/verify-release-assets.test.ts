import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "../../scripts/release/verify-release-assets.sh");

const verify = (version: string, assets: string[]) =>
  spawnSync("bash", [SCRIPT, version], {
    input: assets.map((a) => `${a}\n`).join(""),
    encoding: "utf8",
  });

const complete = (v: string) => [
  `tiddly_${v}_aarch64.dmg`,
  `tiddly_${v}_x64.dmg`,
  `tiddly_${v}_x64-setup.exe`,
  `tiddly_${v}_x64_en-US.msi`,
  `tiddly_${v}_amd64.AppImage`,
  `tiddly_${v}_amd64.deb`,
  `tiddly-${v}-1.x86_64.rpm`,
  `tiddly_${v}_universal.apk`,
  `tiddly-web_${v}.tar.gz`,
];

describe("verify-release-assets.sh", () => {
  it("passes when every required asset is attached", () => {
    const r = verify("0.1.0", complete("0.1.0"));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("ignores extra assets", () => {
    const r = verify("0.1.0", [...complete("0.1.0"), "tiddly_0.1.0_amd64.AppImage.sig"]);
    expect(r.status).toBe(0);
  });

  it("fails and lists each missing asset", () => {
    const r = verify("0.1.0", complete("0.1.0").filter((a) => !a.endsWith(".dmg")));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("tiddly_0.1.0_aarch64.dmg\ntiddly_0.1.0_x64.dmg\n");
  });

  it("fails when the Android APK is missing", () => {
    const r = verify("0.1.0", complete("0.1.0").filter((a) => !a.endsWith(".apk")));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("tiddly_0.1.0_universal.apk\n");
  });

  it("fails when the web app is missing", () => {
    const r = verify("0.1.0", complete("0.1.0").filter((a) => !a.startsWith("tiddly-web_")));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("tiddly-web_0.1.0.tar.gz\n");
  });

  it("fails when the assets are from another version", () => {
    const r = verify("0.2.0", complete("0.1.0"));
    expect(r.status).toBe(1);
    expect(r.stdout.trim().split("\n")).toHaveLength(complete("0.2.0").length);
  });

  it("fails when no version is given", () => {
    const r = verify("", complete("0.1.0"));
    expect(r.status).toBe(2);
  });
});
