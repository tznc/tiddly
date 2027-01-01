import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FALLBACK_VERSION,
  STORE_LINKS,
  detectPlatform,
  listPlatforms,
  pickedPlatform,
  publishedVersion,
  releaseAssets,
} from "./downloads.ts";

const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  ipad: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

const file = (name: string) => `https://github.com/tznc/tiddly/releases/download/v0.1.0/${name}`;

test("detects the desktop platform from the user agent", () => {
  assert.equal(detectPlatform(UA.mac), "macos");
  assert.equal(detectPlatform(UA.windows), "windows");
  assert.equal(detectPlatform(UA.linux), "linux");
});

test("detects the phone platform before the desktop one it names", () => {
  assert.equal(detectPlatform(UA.android), "android");
  assert.equal(detectPlatform(UA.iphone), "ios");
  assert.equal(detectPlatform(UA.ipad), "ios");
});

test("an empty user agent has no platform", () => {
  assert.equal(detectPlatform(""), null);
});

test("names each asset as Tauri's bundler does and links it from that release", () => {
  assert.deepEqual(releaseAssets("0.1.0"), [
    { name: "tiddly_0.1.0_aarch64.dmg", url: file("tiddly_0.1.0_aarch64.dmg") },
    { name: "tiddly_0.1.0_x64.dmg", url: file("tiddly_0.1.0_x64.dmg") },
    { name: "tiddly_0.1.0_x64-setup.exe", url: file("tiddly_0.1.0_x64-setup.exe") },
    { name: "tiddly_0.1.0_x64_en-US.msi", url: file("tiddly_0.1.0_x64_en-US.msi") },
    { name: "tiddly_0.1.0_amd64.AppImage", url: file("tiddly_0.1.0_amd64.AppImage") },
    { name: "tiddly_0.1.0_amd64.deb", url: file("tiddly_0.1.0_amd64.deb") },
    { name: "tiddly-0.1.0-1.x86_64.rpm", url: file("tiddly-0.1.0-1.x86_64.rpm") },
    { name: "tiddly_0.1.0_universal.apk", url: file("tiddly_0.1.0_universal.apk") },
  ]);
});

const redirectsTo = (url: string) => async () => ({ url }) as Response;

test("reads the published version from where GitHub sends the latest release", async () => {
  const get = redirectsTo("https://github.com/tznc/tiddly/releases/tag/v0.2.0");
  assert.equal(await publishedVersion(get), "0.2.0");
});

test("keeps a version that has files when GitHub names no release or cannot be reached", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const offline = async () => {
    throw new TypeError("fetch failed");
  };
  assert.equal(await publishedVersion(redirectsTo("https://github.com/tznc/tiddly/releases")), FALLBACK_VERSION);
  assert.equal(await publishedVersion(offline), FALLBACK_VERSION);
  assert.equal(warn.mock.callCount(), 2);
});

test("groups installers by platform in a fixed order", () => {
  const rows = listPlatforms(releaseAssets("0.1.0"), null).map((p) => [
    p.id,
    p.name,
    p.installers.map((i) => [i.label, i.format, i.href.replace(file(""), "")]),
  ]);
  assert.deepEqual(rows, [
    [
      "macos",
      "macOS",
      [
        ["Apple silicon", ".dmg", "tiddly_0.1.0_aarch64.dmg"],
        ["Intel", ".dmg", "tiddly_0.1.0_x64.dmg"],
      ],
    ],
    [
      "windows",
      "Windows",
      [
        ["Installer", ".exe", "tiddly_0.1.0_x64-setup.exe"],
        ["MSI package", ".msi", "tiddly_0.1.0_x64_en-US.msi"],
      ],
    ],
    [
      "linux",
      "Linux",
      [
        ["AppImage", ".AppImage", "tiddly_0.1.0_amd64.AppImage"],
        ["Debian and Ubuntu", ".deb", "tiddly_0.1.0_amd64.deb"],
        ["Fedora and Red Hat", ".rpm", "tiddly-0.1.0-1.x86_64.rpm"],
      ],
    ],
    ["ios", "iOS", [["App Store", "", STORE_LINKS.appStore]]],
    [
      "android",
      "Android",
      [
        ["APK file", ".apk", "tiddly_0.1.0_universal.apk"],
        ["Google Play", "", STORE_LINKS.googlePlay],
      ],
    ],
  ]);
});

test("puts the visitor's platform first", () => {
  const ids = listPlatforms(releaseAssets("0.1.0"), "android").map((p) => p.id);
  assert.deepEqual(ids, ["android", "macos", "windows", "linux", "ios"]);
});

test("leaves out a platform with no installer, and keeps the store links", () => {
  const macOnly = releaseAssets("0.1.0").filter((a) => a.name.endsWith(".dmg"));
  assert.deepEqual(
    listPlatforms(macOnly, "windows").map((p) => p.id),
    ["macos", "ios", "android"],
  );
  const phones = listPlatforms([], null);
  assert.deepEqual(
    phones.map((p) => [p.id, p.installers.map((i) => i.label)]),
    [
      ["ios", ["App Store"]],
      ["android", ["Google Play"]],
    ],
  );
});

test("links each store listing", () => {
  assert.match(STORE_LINKS.appStore, /^https:\/\/apps\.apple\.com\/app\//);
  assert.equal(STORE_LINKS.googlePlay, "https://play.google.com/store/apps/details?id=com.tiddly.app");
});

test("marks the phone platforms as preview", () => {
  const preview = listPlatforms(releaseAssets("0.1.0"), null).map((p) => [p.id, p.preview]);
  assert.deepEqual(preview, [
    ["macos", false],
    ["windows", false],
    ["linux", false],
    ["ios", true],
    ["android", true],
  ]);
});

test("disables the store links until the listings go live, and puts them last", () => {
  const rows = listPlatforms(releaseAssets("0.1.0"), null)
    .filter((p) => p.preview)
    .map((p) => [p.id, p.installers.map((i) => [i.label, i.disabled])]);
  assert.deepEqual(rows, [
    ["ios", [["App Store", true]]],
    [
      "android",
      [
        ["APK file", false],
        ["Google Play", true],
      ],
    ],
  ]);
  assert.ok(
    listPlatforms(releaseAssets("0.1.0"), null)
      .filter((p) => !p.preview)
      .every((p) => p.installers.every((i) => !i.disabled)),
  );
});

test("pickedPlatform reads a known platform from the query string", () => {
  assert.equal(pickedPlatform("?platform=windows"), "windows");
  assert.equal(pickedPlatform("?platform=beos"), null);
  assert.equal(pickedPlatform(""), null);
});
