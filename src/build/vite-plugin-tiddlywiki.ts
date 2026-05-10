import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { build as esbuildBuild } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import autoprefixer from "autoprefixer";
import { type Plugin, transformWithEsbuild } from "vite";

const execFileAsync = promisify(execFile);

type TiddlerHeader = {
  title: string;
  type: string;
  moduleType: string;
  toHeader: () => string; 
}
const TiddlerBuilder = {
  toHeader(){
    return `title: ${this.title}\ntype: ${this.type}\nmodule-type: ${this.moduleType}`;
  }
}
const ADAPTOR_TIDDLER : TiddlerHeader= {
  title: "$:/plugins/tauri-shim/tauri-syncadaptor.js",
  type: "application/javascript",
  moduleType: "syncadaptor",
  ...TiddlerBuilder
};

const SHELL_TIDDLER : TiddlerHeader = {
  title: "$:/plugins/tiddly-shell/widgets",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",  
  ...TiddlerBuilder

};

const TRASH_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-trash/trash.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

const CMDK_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-cmdk/cmdk.js",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
};

/**
 * TiddlyWiki's `--build` step evaluates bundled plugins under Node inside a constrained sandbox:
 * no `globalThis.crypto` and no DOM. BlockNote/markdown libs expect both at import time — seed crypto via
 * the bundle banner; force decode-named-character-reference to its non-dom implementation (esbuild's
 * `browser` resolver otherwise picks index.dom.js). The widget still runs in a real browser for users.
 */
const editorNodeCryptoBanner =
  ";(function(){try{var g=typeof globalThis!==\"undefined\"?globalThis:typeof global!==\"undefined\"?global:{};if(g.crypto)return;var r=typeof require!==\"undefined\"?require:void 0;if(r&&typeof r===\"function\")g.crypto=r(\"node:crypto\").webcrypto}catch(_){}})();";
const editorBundleExportsConditions = ["import", "require", "module", "default"];

/** This file is `src/build/vite-plugin-tiddlywiki.ts`; paths use `..` from that folder. */
const buildDir = path.dirname(fileURLToPath(import.meta.url));
const decodeNamedCharRefPurePath = path.join(
  buildDir,
  "..",
  "..",
  "node_modules",
  "decode-named-character-reference",
  "index.js",
);

const outputDir = path.join(buildDir, "..", "..", "public", "wiki");
const templateDir = path.join(buildDir, "..", "wiki", "template");
const generatedTemplateDir = path.join(buildDir, "..", "wiki", ".generated", "template");
const adaptorSourceFile = path.join(buildDir, "..", "wiki", "template-src", "tauri-syncadaptor.ts");
const shellSourceFile = path.join(buildDir, "..", "wiki", "template-src", "tiddly-shell.tsx");
const trashSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "tiddly-trash.ts");
const trashCoreSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "trash-core.ts");
const journalListSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "journal-list.ts");
const journalManagerWidgetSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "journal-manager-widget.ts");
const editorSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-editor");
const cmdkSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-cmdk");
const uiComponentsSourceDir = path.join(buildDir, "..", "wiki", "plugins", "components");
const uiLibSourceDir = path.join(buildDir, "..", "wiki", "plugins", "lib");
const cmdkSourceFile = path.join(cmdkSourceDir, "index.tsx");
const sharedPluginSourceFile = path.join(buildDir, "..", "wiki", "plugins", "shared-tags.ts");
const themeSourceDir = path.join(buildDir, "..", "wiki", "template-src", "themes", "tiddly-theme");
const tailwindConfigPath = path.join(buildDir, "..", "..", "tailwind.config.cjs");
const tiddlersDir = path.join(generatedTemplateDir, "tiddlers");
const generatedAdaptorTid = path.join(tiddlersDir, "tauri-syncadaptor.tid");
const generatedShellTid = path.join(tiddlersDir, "tiddly-shell.tid");
const generatedTrashTid = path.join(tiddlersDir, "tiddly-trash.tid");
const generatedCmdkTid = path.join(tiddlersDir, "tiddly-cmdk.tid");
const generatedThemeTid = path.join(tiddlersDir, "tiddly-theme.tid");
const tiddlyWikiCli = path.join(buildDir, "..", "..", "node_modules", "tiddlywiki", "tiddlywiki.js");
const watchTargets = [
  templateDir,
  adaptorSourceFile,
  shellSourceFile,
  trashSourceFile,
  trashCoreSourceFile,
  journalListSourceFile,
  journalManagerWidgetSourceFile,
  editorSourceDir,
  cmdkSourceDir,
  uiComponentsSourceDir,
  uiLibSourceDir,
  sharedPluginSourceFile,
  themeSourceDir,
  tailwindConfigPath,
];

export function tiddlyBuildPlugin(): Plugin {
  let generationPromise: Promise<void> | null = null;

  async function ensureDirClean(dir: string) {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
  }

  // Trailing sep: copy directory *contents* into destination (Node fs.cp quirk).
  async function copyDir(sourceDir: string, destinationDir: string) {
    const source =
      sourceDir.endsWith(path.sep) ? sourceDir : `${sourceDir}${path.sep}`;
    await fs.cp(source, destinationDir, { recursive: true, force: true });
  }

  async function generateAdaptorTiddler() {
    const source = await fs.readFile(adaptorSourceFile, "utf8");
    const transformed = await transformWithEsbuild(source, adaptorSourceFile, {
      loader: "ts",
      target: "es2020",
      format: "iife",
      legalComments: "none",
    });
    // stripIifeWrapper extracts the content of the outer (() => { ... })() so it runs
    // directly in TW5's module sandbox — where `exports` is TW's exports object.
    // esbuild still wraps the source in a __commonJS factory (because the TS source
    // accesses `exports`) and calls require_tauri_syncadaptor() at the end without
    // capturing the result. We append a second call with Object.assign so that
    // adaptorClass (which lives on the factory's local exports / cached result) is
    // copied onto TW's `exports` — the object TW's execute() actually returns.
    const stripped = stripIifeWrapper(transformed.code).trim();
    const javascript = stripped + "\nObject.assign(exports, require_tauri_syncadaptor());";
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(
      generatedAdaptorTid,
      `${ADAPTOR_TIDDLER.toHeader()}\n\n${javascript}\n`,
      "utf8",
    );
  }

  async function generateShellTiddler() {
    // Bundle TSX widgets (shell UI + embedded tiddly-editor). React is inlined;
    // TW Widget base stays external; CJS exports register under `if ($tw.browser)`.
    // Includes the former standalone editor bundle wiring (crypto banner, `.css`
    // as strings, decode-named-character-reference resolver) because BlockNote runs
    // through TW `--build`'s Node eval pass.
    const result = await esbuildBuild({
      entryPoints: [shellSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
      // loader: { ".css": "text" },
      banner: { js: editorNodeCryptoBanner },
      // conditions: editorBundleExportsConditions,
      alias: {
        "decode-named-character-reference": decodeNamedCharRefPurePath,
      },
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(
      generatedShellTid,
      `${SHELL_TIDDLER.toHeader()}\n\n${code}\n`,
      "utf8",
    );
  }

  async function generateTrashTiddler() {
    const result = await esbuildBuild({
      entryPoints: [trashSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(
      generatedTrashTid,
      `${TRASH_TIDDLER.toHeader()}\n\n${code}\n`,
      "utf8",
    );
  }

  async function generateCmdkTiddler() {
    const result = await esbuildBuild({
      entryPoints: [cmdkSourceFile],
      bundle: true,
      format: "cjs",
      platform: "browser",
      target: "es2020",
      legalComments: "none",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      jsx: "automatic",
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(
      generatedCmdkTid,
      `${CMDK_TIDDLER.toHeader()}\n\n${code}\n`,
      "utf8",
    );
  }

  async function generateThemePluginTiddler() {
    const pluginInfo = JSON.parse(
      await fs.readFile(path.join(themeSourceDir, "plugin.info"), "utf8"),
    ) as Record<string, string | string[]>;

    const tiddlersSourceDir = path.join(themeSourceDir, "tiddlers");
    const entries = await fs.readdir(tiddlersSourceDir);
    const cssFiles = entries.filter((e) => e.endsWith(".css"));
    const tidFiles = entries.filter((e) => e.endsWith(".tid"));

    const tiddlers: Record<string, Record<string, string>> = {};
    const parseMetaLines = (metaText: string, fields: Record<string, string>) => {
      for (const line of metaText.split("\n")) {
        const colon = line.indexOf(":");
        if (colon !== -1) {
          const key = line.slice(0, colon).trim();
          if (key) fields[key] = line.slice(colon + 1).trim();
        }
      }
    };
    await Promise.all([
      ...cssFiles.map(async (cssFile) => {
        const sourceCssPath = path.join(tiddlersSourceDir, cssFile);
        const [text, metaText] = await Promise.all([
          fs.readFile(sourceCssPath, "utf8"),
          fs.readFile(path.join(tiddlersSourceDir, `${cssFile}.meta`), "utf8"),
        ]);
        const compiled = await compileThemeCss(sourceCssPath, text);
        const fields: Record<string, string> = { text: compiled };
        parseMetaLines(metaText.trim(), fields);
        tiddlers[fields["title"]] = fields;
      }),
      ...tidFiles.map(async (tidFile) => {
        const raw = await fs.readFile(path.join(tiddlersSourceDir, tidFile), "utf8");
        const sep = raw.indexOf("\n\n");
        const headerText = sep === -1 ? raw : raw.slice(0, sep);
        const body = sep === -1 ? "" : raw.slice(sep + 2);
        const fields: Record<string, string> = { text: body };
        parseMetaLines(headerText, fields);
        tiddlers[fields["title"]] = fields;
      }),
    ]);

    const headerLines = [
      `title: ${pluginInfo["title"]}`,
      `name: ${pluginInfo["name"]}`,
      `description: ${pluginInfo["description"]}`,
      `author: ${pluginInfo["author"]}`,
      `version: ${pluginInfo["version"]}`,
      `core-version: ${pluginInfo["core-version"]}`,
      `plugin-type: ${pluginInfo["plugin-type"]}`,
      `type: application/json`,
    ];
    const dependents = pluginInfo["dependents"];
    if (Array.isArray(dependents) && dependents.length > 0) {
      headerLines.push(`dependents: ${dependents.map((d) => `[[${d}]]`).join(" ")}`);
    }
    const header = headerLines.join("\n");

    const body = JSON.stringify({ tiddlers });
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedThemeTid, `${header}\n\n${body}\n`, "utf8");
  }

  async function buildWiki() {
    await ensureDirClean(generatedTemplateDir);
    await copyDir(templateDir, generatedTemplateDir);
    await Promise.all([
      generateAdaptorTiddler(),
      generateShellTiddler(),
      generateTrashTiddler(),
      generateCmdkTiddler(),
      generateThemePluginTiddler(),
    ]);

    await fs.rm(outputDir, { recursive: true, force: true });
    await fs.mkdir(outputDir, { recursive: true });

    await execFileAsync(process.execPath, [tiddlyWikiCli, generatedTemplateDir, "--output", outputDir, "--build", "app"], {
      cwd: path.join(buildDir, "..", ".."),
    });

    const indexPath = path.join(outputDir, "index.html");
    await fs.access(indexPath);
  }

  async function queueBuild() {
    if (!generationPromise) {
      generationPromise = buildWiki().finally(() => {
        generationPromise = null;
      });
    }
    return generationPromise;
  }

  return {
    name: "tiddlywiki-build",
    async buildStart() {
      watchTargets.forEach((target) => {
        this.addWatchFile(target);
      });
      await queueBuild();
    },
  };
}

function stripIifeWrapper(code: string): string {
  const trimmed = code.trim();
  const match = trimmed.match(/^\(\(\) => \{\n?([\s\S]*)\n?\}\)\(\);?$/);
  if (!match) {
    return trimmed;
  }
  return match[1];
}
    const compileThemeCss = async (sourceCssPath: string, text: string): Promise<string> => {
      const needsTailwindTransform =
        text.includes('@import "tailwindcss"') ||
        text.includes("@tailwind") ||
        text.includes("@apply") ||
        text.includes("@source") ||
        text.includes("@theme");
      if (!needsTailwindTransform) return text;
      const result = await postcss([
        tailwindcss({ config: tailwindConfigPath }),
        autoprefixer(),
      ]).process(text, { from: sourceCssPath });
      return result.css;
    };
