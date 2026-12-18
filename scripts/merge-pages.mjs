// Merges the Docusaurus site build and the web app build into one Cloudflare
// Pages output: the site at the root, the app under _app/ (Vite base "/_app/").
//
//   node scripts/merge-pages.mjs [siteDir] [appDir] [outDir]
//
// Defaults: web/build, dist-web, dist-pages. Fails if an app file would
// overwrite a site file.
import { cpSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const APP_PREFIX = "_app";

const listFiles = (dir) =>
  readdirSync(dir, { recursive: true }).filter((rel) =>
    statSync(join(dir, rel)).isFile(),
  );

export const mergePages = ({ siteDir, appDir, outDir }) => {
  for (const dir of [siteDir, appDir]) {
    if (!existsSync(dir))
      throw new Error(`merge-pages: ${dir} does not exist; build it first`);
  }
  const clashes = listFiles(appDir)
    .map((rel) => join(APP_PREFIX, rel))
    .filter((rel) => existsSync(join(siteDir, rel)));
  if (clashes.length > 0) {
    throw new Error(
      `merge-pages: the app build would overwrite site files: ${clashes.join(", ")}`,
    );
  }
  rmSync(outDir, { recursive: true, force: true });
  cpSync(siteDir, outDir, { recursive: true });
  cpSync(appDir, join(outDir, APP_PREFIX), { recursive: true });
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [siteDir = "web/build", appDir = "dist-web", outDir = "dist-pages"] =
    process.argv.slice(2);
  mergePages({ siteDir, appDir, outDir });
  console.log(
    `merge-pages: wrote ${relative(process.cwd(), outDir) || outDir}`,
  );
}
