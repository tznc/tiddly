// Builds the wiki iframe into OUT_DIR (default public/wiki), without Vite.
// Usage: npm run build:wiki -- [OUT_DIR]
import path from "node:path";
import { buildWikiTemplate } from "../src/build/vite-plugin-tiddlywiki";

const outDir = path.resolve(process.argv[2] ?? "public/wiki");
await buildWikiTemplate(outDir);
console.log(`build:wiki: wrote ${outDir}`);
