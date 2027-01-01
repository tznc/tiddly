import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "esbuild";

/**
 * Build-time trims for the @excalidraw/excalidraw bundle, so the drawing editor works offline
 * inside the single wiki HTML file:
 * - fonts become data URLs (no asset server, no CDN);
 * - optional heavy features are stubbed: mermaid import (~3 MB), font-subsetting wasm (~1.8 MB,
 *   Excalidraw then embeds whole fonts in exports), and non-English locales (~2 MB);
 * - the frame loop for other people's laser pointers is stopped.
 */

const FONT_PATH = /(["'])\.\/fonts\/([A-Za-z]+)\/([\w.-]+\.woff2)\1/g;

export const inlineExcalidrawFonts = (source: string, readFont: (rel: string) => Buffer): string =>
  source.replace(FONT_PATH, (_match, quote: string, family: string, file: string) => {
    if (family === "Xiaolai") return `${quote}local:Xiaolai${quote}`;
    return `${quote}data:font/woff2;base64,${readFont(`${family}/${file}`).toString("base64")}${quote}`;
  });

// Every locale chunk except English and the small translation-progress table.
const LOCALE_CHUNK = /\/locales\/(?!en-|percentages-)[\w-]+\.js$/;
const SUBSET_CHUNK = /subset-(shared|worker)\.chunk\.js$/;

/** `"subset"` for the font-subsetting chunks, `true` for other stubbed imports. */
export const isStubbedExcalidrawImport = (specifier: string): boolean | "subset" => {
  if (SUBSET_CHUNK.test(specifier)) return "subset";
  return specifier === "@excalidraw/mermaid-to-excalidraw" || LOCALE_CHUNK.test(specifier);
};

export const STUBS = {
  // Importing the worker fails, so Excalidraw falls back to the main thread, where
  // "subsetting" returns the whole font.
  "subset-worker": 'throw new Error("tiddly: font subsetting is disabled");',
  "subset-shared": `
    export const Commands = { Subset: "SUBSET" };
    export const toBase64 = async (data) => {
      const bytes = new Uint8Array(data);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return "data:font/woff2;base64," + btoa(binary);
    };
    export const subsetToBinary = async (data) => data;
    export const subsetToBase64 = (data) => toBase64(data);`,
  mermaid:
    'export const parseMermaidToExcalidraw = async () => { throw new Error("Mermaid import is not available in Tiddly"); };',
  locale: "export default {};",
};

const LASER_LOOP = "onFrame(){this.updateCollabTrails()}";

/**
 * An open editor asks for a frame for ever to draw the laser pointers of other people. The app has none, so the
 * first frame is the last. The user's own laser pointer has a loop of its own.
 */
export const stopIdleLaserLoop = (source: string): string => {
  if (!source.includes(LASER_LOOP)) throw new Error("tiddly: the laser pointer loop of Excalidraw was not found");
  return source.replace(LASER_LOOP, "onFrame(){this.updateCollabTrails();return true}");
};

export const excalidrawBundlePlugin = (): Plugin => ({
  name: "tiddly-excalidraw",
  setup(build) {
    build.onResolve({ filter: /^tiddly-excalidraw-css$/ }, () => ({
      path: path.join(path.dirname(createRequire(import.meta.url).resolve("@excalidraw/excalidraw")), "index.css"),
    }));
    build.onResolve({ filter: /mermaid-to-excalidraw$|subset-(shared|worker)\.chunk\.js$|\/locales\// }, (args) => {
      const stub = isStubbedExcalidrawImport(args.path);
      if (!stub) return undefined;
      const kind =
        stub === "subset"
          ? args.path.includes("worker")
            ? "subset-worker"
            : "subset-shared"
          : args.path.includes("mermaid")
            ? "mermaid"
            : "locale";
      return { path: kind, namespace: "excalidraw-stub" };
    });
    build.onLoad({ filter: /.*/, namespace: "excalidraw-stub" }, (args) => ({
      contents: STUBS[args.path as keyof typeof STUBS],
      loader: "js",
    }));
    build.onLoad({ filter: /@excalidraw[/\\]excalidraw[/\\]dist[/\\]prod[/\\].*\.(js|css)$/ }, (args) => {
      const fontsDir = path.join(
        args.path.slice(0, args.path.lastIndexOf(`${path.sep}prod${path.sep}`)),
        "prod",
        "fonts",
      );
      const source = inlineExcalidrawFonts(readFileSync(args.path, "utf8"), (rel) =>
        readFileSync(path.join(fontsDir, rel)),
      );
      const contents = path.basename(args.path) === "index.js" ? stopIdleLaserLoop(source) : source;
      return { contents, loader: args.path.endsWith(".css") ? "text" : "js" };
    });
  },
});
