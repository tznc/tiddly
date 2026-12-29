// The download page's data: which installer goes with which platform, and where to get it.
// Ported from treq's web/src/lib/downloads.ts.

const REPO_RELEASES = "https://github.com/tznc/tiddly/releases";
export const RELEASES_HREF = `${REPO_RELEASES}/latest`;

// These are the file names Tauri's bundler gives each target in src-tauri/tauri.conf.json:
// productName "tiddly", bundle targets "all". Tauri names the Android build app-universal-release.apk.
// The release workflow uploads it as tiddly_<version>_universal.apk and keeps the desktop names.
// Change this list if the workflow renames them.
export const TAURI_BUNDLE_ASSET_NAMES = [
  "tiddly_{version}_aarch64.dmg",
  "tiddly_{version}_x64.dmg",
  "tiddly_{version}_x64-setup.exe",
  "tiddly_{version}_x64_en-US.msi",
  "tiddly_{version}_amd64.AppImage",
  "tiddly_{version}_amd64.deb",
  "tiddly-{version}-1.x86_64.rpm",
  "tiddly_{version}_universal.apk",
];

// No store listing exists yet. Apple assigns the App Store ID when the listing is made, so that
// link is a placeholder. The Google Play link uses the applicationId in
// src-tauri/gen/android/app/build.gradle.kts and works once the listing is published.
export const APP_STORE_ID_PLACEHOLDER = "APP_STORE_ID_PLACEHOLDER";
export const STORE_LINKS = {
  appStore: `https://apps.apple.com/app/id${APP_STORE_ID_PLACEHOLDER}`,
  googlePlay: "https://play.google.com/store/apps/details?id=com.tiddly.app",
};

// The listings are not live yet, so the page shows the store buttons disabled. Set to true
// once both listings are published.
export const STORES_LIVE = false;

// The site build uses this version when it cannot reach GitHub. Its files stay online.
export const FALLBACK_VERSION = "0.1.0";

// The newest published release's version, read from the tag that GitHub sends /releases/latest to.
// tauri.conf.json already names the next version, which has no files until its release is published.
export const publishedVersion = async (get: typeof fetch = fetch): Promise<string> => {
  const response = await get(RELEASES_HREF, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const version = response?.url.match(/\/releases\/tag\/v([^/]+)$/)?.[1];
  if (version) return version;
  console.warn(`No published release found at ${RELEASES_HREF}. The download page links ${FALLBACK_VERSION}.`);
  return FALLBACK_VERSION;
};

export type ReleaseAsset = { name: string; url: string };

// Links each file by its release tag, so the links keep working after a newer release.
export const releaseAssets = (version: string): ReleaseAsset[] =>
  TAURI_BUNDLE_ASSET_NAMES.map((pattern) => {
    const name = pattern.replace("{version}", version);
    return { name, url: `${REPO_RELEASES}/download/v${version}/${name}` };
  });

export type PlatformId = "macos" | "windows" | "linux" | "ios" | "android";

export type InstallerLink = { href: string; label: string; format: string; disabled: boolean };

export type PlatformDownloads = {
  id: PlatformId;
  name: string;
  /** The phone apps are not yet stable. */
  preview: boolean;
  installers: InstallerLink[];
};

export const PREVIEW_PLATFORMS: readonly PlatformId[] = ["ios", "android"];

// iOS user agents also contain "Mac OS X", and Android's contain "Linux", so phones go first.
export const detectPlatform = (userAgent: string): PlatformId | null => {
  if (/Android/.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  if (/Mac OS X/.test(userAgent)) return "macos";
  if (/Windows/.test(userAgent)) return "windows";
  if (/Linux/.test(userAgent)) return "linux";
  return null;
};

const ARM = /aarch64|arm64/i;

// A release file matched by extension, or a fixed store link.
type InstallerSpec = { label: string } & ({ ext: RegExp; format: string; arm?: boolean } | { href: string });

const PLATFORMS: { id: PlatformId; name: string; installers: InstallerSpec[] }[] = [
  {
    id: "macos",
    name: "macOS",
    installers: [
      { ext: /\.dmg$/i, format: ".dmg", label: "Apple silicon", arm: true },
      { ext: /\.dmg$/i, format: ".dmg", label: "Intel", arm: false },
    ],
  },
  {
    id: "windows",
    name: "Windows",
    installers: [
      { ext: /\.exe$/i, format: ".exe", label: "Installer" },
      { ext: /\.msi$/i, format: ".msi", label: "MSI package" },
    ],
  },
  {
    id: "linux",
    name: "Linux",
    installers: [
      { ext: /\.AppImage$/i, format: ".AppImage", label: "AppImage" },
      { ext: /\.deb$/i, format: ".deb", label: "Debian and Ubuntu" },
      { ext: /\.rpm$/i, format: ".rpm", label: "Fedora and Red Hat" },
    ],
  },
  { id: "ios", name: "iOS", installers: [{ href: STORE_LINKS.appStore, label: "App Store" }] },
  {
    id: "android",
    name: "Android",
    installers: [
      { href: STORE_LINKS.googlePlay, label: "Google Play" },
      { ext: /\.apk$/i, format: ".apk", label: "APK file" },
    ],
  },
];

/** The platform a link asks for: `/download/?platform=windows`. */
export const pickedPlatform = (search: string): PlatformId | null => {
  const id = new URLSearchParams(search).get("platform");
  return PLATFORMS.find((p) => p.id === id)?.id ?? null;
};

// Groups the installers by platform, the `current` platform first. A platform with no store
// link and no file in the assets is left out.
export const listPlatforms = (assets: ReleaseAsset[], current: PlatformId | null): PlatformDownloads[] => {
  const platforms = PLATFORMS.map(({ id, name, installers }) => ({
    id,
    name,
    preview: PREVIEW_PLATFORMS.includes(id),
    installers: installers
      .flatMap((spec): InstallerLink[] => {
        if ("href" in spec) return [{ href: spec.href, label: spec.label, format: "", disabled: !STORES_LIVE }];
        const { ext, format, label, arm } = spec;
        const match = assets.find((a) => ext.test(a.name) && (arm === undefined || ARM.test(a.name) === arm));
        return match ? [{ href: match.url, label, format, disabled: false }] : [];
      })
      // A disabled store button never takes the primary slot.
      .sort((a, b) => Number(a.disabled) - Number(b.disabled)),
  })).filter((p) => p.installers.length > 0);
  return [...platforms.filter((p) => p.id === current), ...platforms.filter((p) => p.id !== current)];
};
