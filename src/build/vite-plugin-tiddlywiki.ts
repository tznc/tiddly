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
};

const TiddlerBuilder = {
  toHeader() {
    return `title: ${this.title}\ntype: ${this.type}\nmodule-type: ${this.moduleType}`;
  },
};

const ADAPTOR_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tauri-shim/tauri-syncadaptor.js",
  type: "application/javascript",
  moduleType: "syncadaptor",
  ...TiddlerBuilder,
};

const SHELL_TIDDLER: TiddlerHeader = {
  title: "$:/plugins/tiddly-shell/widgets",
  type: ADAPTOR_TIDDLER.type,
  moduleType: "widget",
  ...TiddlerBuilder,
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

const buildDir = path.dirname(fileURLToPath(import.meta.url));
const outputDir = path.join(buildDir, "..", "..", "public", "wiki");
const templateDir = path.join(buildDir, "..", "wiki", "template");
const generatedTemplateDir = path.join(buildDir, "..", "wiki", ".generated", "template");
const adaptorSourceFile = path.join(buildDir, "..", "wiki", "template-src", "tauri-syncadaptor.ts");
const shellSourceFile = path.join(buildDir, "..", "wiki", "template-src", "tiddly-shell.tsx");
const trashSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "tiddly-trash.ts");
const trashCoreSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "trash-core.ts");
const journalListSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "journal-list.ts");
const journalManagerWidgetSourceFile = path.join(buildDir, "..", "wiki", "plugins", "tiddly-trash", "journal-manager-widget.ts");
const cmdkSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-cmdk");
const editorSourceDir = path.join(buildDir, "..", "wiki", "plugins", "tiddly-editor");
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
const generatedEditorTid = path.join(tiddlersDir, "tiddly-editor.tid");
const tiddlyWikiCli = path.join(buildDir, "..", "..", "node_modules", "tiddlywiki", "tiddlywiki.js");

const watchTargets = [
  templateDir,
  adaptorSourceFile,
  shellSourceFile,
  trashSourceFile,
  trashCoreSourceFile,
  journalListSourceFile,
  journalManagerWidgetSourceFile,
  cmdkSourceDir,
  editorSourceDir,
  uiComponentsSourceDir,
  uiLibSourceDir,
  sharedPluginSourceFile,
  themeSourceDir,
  tailwindConfigPath,
];

type PluginPackConfig = {
  sourceDir: string;
  outputTidPath: string;
  generatedJsTiddlers?: Array<{
    entryPoint: string;
    title: string;
    moduleType: string;
  }>;
  tailwindSources: string[];
};

function parseMetaLines(metaText: string, fields: Record<string, string>): void {
  for (const line of metaText.split("\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    if (!key) continue;
    fields[key] = line.slice(colon + 1).trim();
  }
}

async function compileCss(sourceCssPath: string, text: string): Promise<string> {
  const needsTailwindTransform =
    text.includes('@import "tailwindcss"') ||
    text.includes("@tailwind") ||
    text.includes("@apply") ||
    text.includes("@source") ||
    text.includes("@theme");
  if (!needsTailwindTransform) return text;
  const result = await postcss([tailwindcss({ config: tailwindConfigPath }), autoprefixer()]).process(text, {
    from: sourceCssPath,
  });
  return result.css;
}

async function generatePluginPack(config: PluginPackConfig): Promise<void> {
  const pluginInfo = JSON.parse(await fs.readFile(path.join(config.sourceDir, "plugin.info"), "utf8")) as Record<
    string,
    string | string[]
  >;
  const tiddlersSourceDir = path.join(config.sourceDir, "tiddlers");
  const entries = await fs.readdir(tiddlersSourceDir);
  const cssFiles = entries.filter((entry) => entry.endsWith(".css"));
  const tidFiles = entries.filter((entry) => entry.endsWith(".tid"));

  const tiddlers: Record<string, Record<string, string>> = {};

  await Promise.all([
    ...cssFiles.map(async (cssFile) => {
      const sourceCssPath = path.join(tiddlersSourceDir, cssFile);
      const [text, metaText] = await Promise.all([
        fs.readFile(sourceCssPath, "utf8"),
        fs.readFile(path.join(tiddlersSourceDir, `${cssFile}.meta`), "utf8"),
      ]);
      const compiled = await compileCss(sourceCssPath, text);
      const fields: Record<string, string> = { text: compiled };
      parseMetaLines(metaText.trim(), fields);
      tiddlers[String(fields.title)] = fields;
    }),
    ...tidFiles.map(async (tidFile) => {
      const raw = await fs.readFile(path.join(tiddlersSourceDir, tidFile), "utf8");
      const sep = raw.indexOf("\n\n");
      const headerText = sep === -1 ? raw : raw.slice(0, sep);
      const body = sep === -1 ? "" : raw.slice(sep + 2);
      const fields: Record<string, string> = { text: body };
      parseMetaLines(headerText, fields);
      tiddlers[String(fields.title)] = fields;
    }),
  ]);

  if (config.generatedJsTiddlers?.length) {
    for (const jsTid of config.generatedJsTiddlers) {
      const result = await esbuildBuild({
        entryPoints: [jsTid.entryPoint],
        bundle: true,
        format: "cjs",
        platform: "browser",
        target: "es2020",
        legalComments: "none",
        write: false,
        jsx: "automatic",
        external: ["$:/core/modules/widgets/widget.js"],
      });
      tiddlers[jsTid.title] = {
        title: jsTid.title,
        type: "application/javascript",
        "module-type": jsTid.moduleType,
        text: result.outputFiles[0].text,
      };
    }
  }

  const headerLines = [
    `title: ${pluginInfo["title"]}`,
    `name: ${pluginInfo["name"]}`,
    `description: ${pluginInfo["description"]}`,
    `author: ${pluginInfo["author"]}`,
    `version: ${pluginInfo["version"]}`,
    `core-version: ${pluginInfo["core-version"]}`,
    `plugin-type: ${pluginInfo["plugin-type"]}`,
    "type: application/json",
  ];
  const dependents = pluginInfo["dependents"];
  if (Array.isArray(dependents) && dependents.length > 0) {
    headerLines.push(`dependents: ${dependents.map((d) => `[[${d}]]`).join(" ")}`);
  }

  const body = JSON.stringify({ tiddlers });
  await fs.mkdir(tiddlersDir, { recursive: true });
  await fs.writeFile(config.outputTidPath, `${headerLines.join("\n")}\n\n${body}\n`, "utf8");
}

export function tiddlyBuildPlugin(): Plugin {
  let generationPromise: Promise<void> | null = null;

  async function ensureDirClean(dir: string) {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
  }

  async function copyDir(sourceDir: string, destinationDir: string) {
    const source = sourceDir.endsWith(path.sep) ? sourceDir : `${sourceDir}${path.sep}`;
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
    const stripped = stripIifeWrapper(transformed.code).trim();
    const javascript = stripped + "\nObject.assign(exports, require_tauri_syncadaptor());";
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedAdaptorTid, `${ADAPTOR_TIDDLER.toHeader()}\n\n${javascript}\n`, "utf8");
  }

  async function generateShellTiddler() {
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
    });

    const code = result.outputFiles[0].text;
    await fs.mkdir(tiddlersDir, { recursive: true });
    await fs.writeFile(generatedShellTid, `${SHELL_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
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
    await fs.writeFile(generatedTrashTid, `${TRASH_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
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
    await fs.writeFile(generatedCmdkTid, `${CMDK_TIDDLER.toHeader()}\n\n${code}\n`, "utf8");
  }

  async function buildWiki() {
    await ensureDirClean(generatedTemplateDir);
    await copyDir(templateDir, generatedTemplateDir);
    await Promise.all([
      generateAdaptorTiddler(),
      generateShellTiddler(),
      generateTrashTiddler(),
      generateCmdkTiddler(),
      generatePluginPack({
        sourceDir: themeSourceDir,
        outputTidPath: generatedThemeTid,
        tailwindSources: [themeSourceDir, path.join(buildDir, "..", "wiki", "template-src")],
      }),
      generatePluginPack({
        sourceDir: editorSourceDir,
        outputTidPath: generatedEditorTid,
        generatedJsTiddlers: [
          {
            entryPoint: path.join(editorSourceDir, "widgets.tsx"),
            title: "$:/plugins/tiddly-editor/widgets",
            moduleType: "widget",
          },
        ],
        tailwindSources: [editorSourceDir],
      }),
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
