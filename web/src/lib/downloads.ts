// The download page's data: which installer goes with which platform, and where to get it.
// Ported from treq's web/src/lib/downloads.ts.

export const RELEASES_HREF = 'https://github.com/tznc/tiddly/releases/latest';

// The repo has no release workflow yet, so these are the file names Tauri's bundler gives each
// target in src-tauri/tauri.conf.json: productName "tiddly", bundle targets "all". The release
// must upload them under these names. Change this list if a release workflow renames them.
export const TAURI_BUNDLE_ASSET_NAMES = [
  'tiddly_{version}_aarch64.dmg',
  'tiddly_{version}_x64.dmg',
  'tiddly_{version}_x64-setup.exe',
  'tiddly_{version}_x64_en-US.msi',
  'tiddly_{version}_amd64.AppImage',
  'tiddly_{version}_amd64.deb',
  'tiddly-{version}-1.x86_64.rpm',
];

export type ReleaseAsset = {name: string; url: string};

// Links each asset from the latest release, which GitHub resolves to a file in that release.
export const releaseAssets = (version: string): ReleaseAsset[] =>
  TAURI_BUNDLE_ASSET_NAMES.map((pattern) => {
    const name = pattern.replace('{version}', version);
    return {name, url: `${RELEASES_HREF}/download/${name}`};
  });

export type PlatformId = 'macos' | 'windows' | 'linux';

export type InstallerLink = {href: string; label: string; format: string};

export type PlatformDownloads = {id: PlatformId; name: string; installers: InstallerLink[]};

// iOS user agents also contain "Mac OS X", and Android's contain "Linux". Tiddly has no phone app.
export const detectPlatform = (userAgent: string): PlatformId | null => {
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) return null;
  if (/Mac OS X/.test(userAgent)) return 'macos';
  if (/Windows/.test(userAgent)) return 'windows';
  if (/Linux/.test(userAgent)) return 'linux';
  return null;
};

const ARM = /aarch64|arm64/i;

const PLATFORMS: {
  id: PlatformId;
  name: string;
  installers: {ext: RegExp; format: string; label: string; arm?: boolean}[];
}[] = [
  {id: 'macos', name: 'macOS', installers: [
    {ext: /\.dmg$/i, format: '.dmg', label: 'Apple silicon', arm: true},
    {ext: /\.dmg$/i, format: '.dmg', label: 'Intel', arm: false},
  ]},
  {id: 'windows', name: 'Windows', installers: [
    {ext: /\.exe$/i, format: '.exe', label: 'Installer'},
    {ext: /\.msi$/i, format: '.msi', label: 'MSI package'},
  ]},
  {id: 'linux', name: 'Linux', installers: [
    {ext: /\.AppImage$/i, format: '.AppImage', label: 'AppImage'},
    {ext: /\.deb$/i, format: '.deb', label: 'Debian and Ubuntu'},
    {ext: /\.rpm$/i, format: '.rpm', label: 'Fedora and Red Hat'},
  ]},
];

// Groups the installers by platform, the visitor's platform first.
// A platform with no installer in the assets is left out.
export const listPlatforms = (
  assets: ReleaseAsset[],
  current: PlatformId | null,
): PlatformDownloads[] => {
  const platforms = PLATFORMS.map(({id, name, installers}) => ({
    id,
    name,
    installers: installers.flatMap(({ext, format, label, arm}) => {
      const match = assets.find(
        (a) => ext.test(a.name) && (arm === undefined || ARM.test(a.name) === arm),
      );
      return match ? [{href: match.url, label, format}] : [];
    }),
  })).filter((p) => p.installers.length > 0);
  return [
    ...platforms.filter((p) => p.id === current),
    ...platforms.filter((p) => p.id !== current),
  ];
};
