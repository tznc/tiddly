import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { type Plugin, transformWithEsbuild } from "vite";

const execFileAsync = promisify(execFile);

const ADAPTOR_TIDDLER_TITLE = "$:/plugins/tauri-shim/tauri-syncadaptor.js";

const ADAPTOR_TIDDLER_HEADER = `title: ${ADAPTOR_TIDDLER_TITLE}
type: application/javascript
module-type: syncadaptor
`;

interface TiddlyWikiBuildPluginOptions {
  rootDir: string;
  outputDir: string;
  templateDir: string;
  generatedTemplateDir: string;
  adaptorSourceFile: string;
}

export function tiddlyWikiBuildPlugin(options: TiddlyWikiBuildPluginOptions): Plugin {
  const {
    adaptorSourceFile,
    generatedTemplateDir,
    outputDir,
    rootDir,
    templateDir,
  } = options;

  const tiddlersDir = path.join(generatedTemplateDir, "tiddlers");
  const generatedAdaptorTid = path.join(tiddlersDir, "tauri-syncadaptor.tid");
  const tiddlyWikiCli = path.join(rootDir, "node_modules", "tiddlywiki", "tiddlywiki.js");
  const watchTargets = [templateDir, adaptorSourceFile];

  let generationPromise: Promise<void> | null = null;

  async function ensureDirClean(dir: string) {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.mkdir(dir, { recursive: true });
  }

  async function copyDir(sourceDir: string, destinationDir: string) {
    await fs.mkdir(destinationDir, { recursive: true });
    const entries = await fs.readdir(sourceDir, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry: Dirent) => {
        const sourcePath = path.join(sourceDir, entry.name);
        const destinationPath = path.join(destinationDir, entry.name);
        if (entry.isDirectory()) {
          await copyDir(sourcePath, destinationPath);
          return;
        }
        await fs.copyFile(sourcePath, destinationPath);
      }),
    );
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
      `${ADAPTOR_TIDDLER_HEADER}\n${javascript}\n`,
      "utf8",
    );
  }

  async function buildWiki() {
    await ensureDirClean(generatedTemplateDir);
    await copyDir(templateDir, generatedTemplateDir);
    await generateAdaptorTiddler();

    await fs.rm(outputDir, { recursive: true, force: true });
    await fs.mkdir(outputDir, { recursive: true });

    await execFileAsync(process.execPath, [tiddlyWikiCli, generatedTemplateDir, "--output", outputDir, "--build", "app"], {
      cwd: rootDir,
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
    configureServer(server) {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const trigger = () => {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          void queueBuild()
            .then(() => {
              server.ws.send({ type: "full-reload", path: "/wiki/index.html" });
            })
            .catch((error) => {
              server.config.logger.error(`[tiddlywiki-build] ${String(error)}`);
            });
        }, 50);
      };

      watchTargets.forEach((target) => {
        server.watcher.add(target);
      });

      server.watcher.on("add", trigger);
      server.watcher.on("change", trigger);
      server.watcher.on("unlink", trigger);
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
