import assert from "node:assert/strict";
import { test } from "node:test";
import { detectPlatform, listPlatforms, releaseAssets } from "./downloads.ts";

const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

const latest = (name: string) => `https://github.com/tznc/tiddly/releases/latest/download/${name}`;

test("detects the desktop platform from the user agent", () => {
  assert.equal(detectPlatform(UA.mac), "macos");
  assert.equal(detectPlatform(UA.windows), "windows");
  assert.equal(detectPlatform(UA.linux), "linux");
});

test("phones and an empty user agent have no platform", () => {
  assert.equal(detectPlatform(UA.android), null);
  assert.equal(detectPlatform(UA.iphone), null);
  assert.equal(detectPlatform(""), null);
});

test("names each asset as Tauri's bundler does and links it from the latest release", () => {
  assert.deepEqual(releaseAssets("0.1.0"), [
    { name: "tiddly_0.1.0_aarch64.dmg", url: latest("tiddly_0.1.0_aarch64.dmg") },
    { name: "tiddly_0.1.0_x64.dmg", url: latest("tiddly_0.1.0_x64.dmg") },
    { name: "tiddly_0.1.0_x64-setup.exe", url: latest("tiddly_0.1.0_x64-setup.exe") },
    { name: "tiddly_0.1.0_x64_en-US.msi", url: latest("tiddly_0.1.0_x64_en-US.msi") },
    { name: "tiddly_0.1.0_amd64.AppImage", url: latest("tiddly_0.1.0_amd64.AppImage") },
    { name: "tiddly_0.1.0_amd64.deb", url: latest("tiddly_0.1.0_amd64.deb") },
    { name: "tiddly-0.1.0-1.x86_64.rpm", url: latest("tiddly-0.1.0-1.x86_64.rpm") },
  ]);
});

test("groups installers by platform in a fixed order", () => {
  const rows = listPlatforms(releaseAssets("0.1.0"), null).map((p) => [
    p.id,
    p.name,
    p.installers.map((i) => [i.label, i.format, i.href.replace(latest(""), "")]),
  ]);
  assert.deepEqual(rows, [
    ["macos", "macOS", [
      ["Apple silicon", ".dmg", "tiddly_0.1.0_aarch64.dmg"],
      ["Intel", ".dmg", "tiddly_0.1.0_x64.dmg"],
    ]],
    ["windows", "Windows", [
      ["Installer", ".exe", "tiddly_0.1.0_x64-setup.exe"],
      ["MSI package", ".msi", "tiddly_0.1.0_x64_en-US.msi"],
    ]],
    ["linux", "Linux", [
      ["AppImage", ".AppImage", "tiddly_0.1.0_amd64.AppImage"],
      ["Debian and Ubuntu", ".deb", "tiddly_0.1.0_amd64.deb"],
      ["Fedora and Red Hat", ".rpm", "tiddly-0.1.0-1.x86_64.rpm"],
    ]],
  ]);
});

test("puts the visitor's platform first", () => {
  const ids = listPlatforms(releaseAssets("0.1.0"), "linux").map((p) => p.id);
  assert.deepEqual(ids, ["linux", "macos", "windows"]);
});

test("leaves out a platform with no installer", () => {
  const macOnly = releaseAssets("0.1.0").filter((a) => a.name.endsWith(".dmg"));
  assert.deepEqual(listPlatforms(macOnly, "windows").map((p) => p.id), ["macos"]);
  assert.deepEqual(listPlatforms([], "macos"), []);
});
