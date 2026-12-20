// Compiles the app shell's Tailwind CSS (src/App.css) into one stylesheet, for
// the web app on the Docusaurus site. The site links it only on app routes, so
// Tailwind's reset never reaches the docs.
// Usage: npm run build:app-css -- OUT_FILE
import fs from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import autoprefixer from "autoprefixer";
import postcss, { type Plugin } from "postcss";

// The site's CSS is in cascade layers (Docusaurus future.v4), and layers
// declared first lose. Unlayered, the app's CSS wins whichever stylesheet the
// page loads first. Tailwind writes its layers in priority order, so the
// unwrapped rules keep it.
const unlayer: Plugin = {
  postcssPlugin: "unlayer",
  OnceExit(root) {
    root.walkAtRules("layer", (rule) => {
      if (rule.nodes) rule.replaceWith(rule.nodes);
      else rule.remove();
    });
  },
};

const to = process.argv[2];
if (!to) throw new Error("usage: npm run build:app-css -- OUT_FILE");
const from = path.resolve("src/App.css");
const result = await postcss([tailwindcss({ base: process.cwd() }), autoprefixer, unlayer]).process(
  await fs.readFile(from, "utf8"),
  { from, to: path.resolve(to) },
);
await fs.mkdir(path.dirname(path.resolve(to)), { recursive: true });
await fs.writeFile(path.resolve(to), result.css);
console.log(`build:app-css: wrote ${path.resolve(to)}`);
