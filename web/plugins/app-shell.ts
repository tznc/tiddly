import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LoadContext, Plugin } from "@docusaurus/types";
import { APP_ROUTES } from "../../src/web/routes";
import { KIT_PREVIEW_PATH, kitPreviewHeaders } from "../src/lib/kit-preview";
import {
  APP_SHELL_BASE,
  APP_SHELL_CSS,
  appShellRoutes,
  docsRedirects,
  importMetaEnv,
  inlineScriptHashes,
  MOVED_DOCS,
  pagesHeaders,
  pagesRedirects,
} from "../src/lib/app-shell";

// Runs in Node.js. Hosts the web app (../src/App.tsx) on the app routes.

const repoRoot = path.resolve(__dirname, "..", "..");
const SRS_STYLES = "src/wiki/template/tiddlers/$__plugins_tiddly-srs_styles.tid";

/** Gitignored. docusaurus.config.ts serves it as a static directory. */
export const APP_SHELL_STATIC_DIR = path.join(__dirname, "..", ".app-shell");

// Streams the build's output: it is long, and the site build log should show it.
const run = (script: string, out: string) =>
  new Promise<void>((resolve, reject) => {
    // Minified: Cloudflare Pages serves files up to 25 MiB (see build:wiki).
    spawn("npm", ["run", "-s", script, "--", out], {
      cwd: repoRoot,
      stdio: "inherit",
      env: { ...process.env, TIDDLY_MINIFY_WIKI: "1" },
    })
      .on("error", reject)
      .on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`npm run ${script} exited with ${code}`))));
  });

const webPackage = (name: string) => path.dirname(require.resolve(`${name}/package.json`, { paths: [__dirname] }));

export default function appShell(_context: LoadContext): Plugin {
  return {
    name: "app-shell",
    // The wiki iframe (/web/wiki/index.html) and the shell's stylesheet
    // (/web/app.css). Both build from the repository root, with its dependencies.
    async loadContent() {
      const out = path.join(APP_SHELL_STATIC_DIR, APP_SHELL_BASE);
      await Promise.all([
        run("build:wiki", path.join(out, "wiki")),
        run("build:app-css", path.join(out, APP_SHELL_CSS)),
      ]);
    },
    async contentLoaded({ actions }) {
      for (const route of appShellRoutes(APP_ROUTES)) {
        actions.addRoute({ ...route, component: "@site/src/components/AppShell" });
      }
      // The frame the UI kit docs render their live examples in (src/lib/kit-preview.ts).
      actions.addRoute({ path: KIT_PREVIEW_PATH, exact: true, component: "@site/src/components/KitPreview" });
    },
    // Cloudflare Pages reads these from the build. No middleware runs on the
    // site: _redirects serves /settings/* and /invite/* subpaths their page,
    // and _headers sets the app pages' CSP (with the page's inline script hash).
    async postBuild({ outDir }) {
      const shell = await readFile(path.join(outDir, APP_SHELL_BASE, "index.html"), "utf8");
      await writeFile(path.join(outDir, "_redirects"), pagesRedirects(APP_ROUTES) + docsRedirects(MOVED_DOCS));
      const hashes = await inlineScriptHashes(shell);
      await writeFile(path.join(outDir, "_headers"), pagesHeaders(APP_ROUTES, hashes) + kitPreviewHeaders(hashes));
    },
    configureWebpack(_config, _isServer, { currentBundler }) {
      return {
        resolve: {
          alias: {
            "@tiddly/app": path.join(repoRoot, "src", "web", "entry.tsx"),
            "@tiddly/ui-kit": path.join(repoRoot, "src", "wiki", "plugins", "tiddly-ui", "kit.ts"),
            "@tiddly/srs": path.join(repoRoot, "src", "wiki", "plugins", "tiddly-srs"),
            "@tiddly/srs-styles": path.join(repoRoot, SRS_STYLES),
            // The app's files resolve packages from the repository root, which
            // has its own React. One copy only: the site's.
            react: webPackage("react"),
            "react-dom": webPackage("react-dom"),
          },
        },
        module: { rules: [{ test: /\.tid$/, type: "asset/source" }] },
        plugins: [
          new currentBundler.instance.DefinePlugin({
            // In parentheses, or `() => import.meta.env.MODE` becomes a function body.
            "import.meta.env": `(${JSON.stringify(importMetaEnv(process.env))})`,
          }),
        ],
      };
    },
  };
}
