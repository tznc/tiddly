// Stages what the video shows into public/, the Remotion public dir: the
// site's fonts (the same @fontsource packages the site uses) and its logo from
// design/brand, beside the clips `npm run demo` in e2e/ records into
// public/clips/. Fails before a render when any is missing, with the command
// that makes it.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { clipsUsed } from "../src/timeline.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const publicDir = `${root}public/`;
const staticDir = fileURLToPath(new URL("../../static/", import.meta.url));
const modules = `${root}node_modules/`;
const site: [from: string, to: string][] = [
  ["../../design/brand/logo-light.png", "img/logo.png"],
  [
    "node_modules/@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2",
    "fonts/gabarito-latin-wght-normal.woff2",
  ],
  [
    "node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
    "fonts/figtree-latin-wght-normal.woff2",
  ],
  ["node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2", "fonts/dm-mono-latin-400-normal.woff2"],
  ["node_modules/@fontsource/dm-mono/files/dm-mono-latin-500-normal.woff2", "fonts/dm-mono-latin-500-normal.woff2"],
];
// `npm run encode` and `npm run poster` write here; it is gitignored and ffmpeg won't make it.
mkdirSync(`${staticDir}video`, { recursive: true });
if (!existsSync(modules)) {
  console.error(`No ${modules}: run \`npm ci\` in web/demo first.`);
  process.exit(1);
}
for (const [from, to] of site) {
  mkdirSync(dirname(publicDir + to), { recursive: true });
  copyFileSync(root + from, publicDir + to);
}
const clips = clipsUsed().flatMap((id) => [`clips/${id}.mp4`, `clips/${id}.json`]);
const missing = clips.filter((file) => !existsSync(publicDir + file));
if (missing.length > 0) {
  console.error(
    `Missing ${missing.length} demo clip file(s) in ${publicDir}:\n  ${missing.join("\n  ")}\n` +
      "Record them with `npm run demo` in e2e/ (under xvfb-run on Linux).",
  );
  process.exit(1);
}
console.log(`Staged ${site.length} site assets; all ${clips.length} clip files present in ${publicDir}`);
