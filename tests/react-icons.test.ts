import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = path.join(process.cwd(), "src");
// Canvas edges are drawn lines, not icons.
const INLINE_SVG_ALLOWED = new Set(["wiki/plugins/tiddly-canvas/canvas-surface.tsx"]);
const GLYPHS = "‹›↑↓←→−+×✕⋯…☰▶▸▾⚙☾☀⌕";

const sources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === ".generated" ? [] : sources(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });

const files = sources(srcDir).map((file) => ({
  name: path.relative(srcDir, file),
  text: fs.readFileSync(file, "utf8"),
}));

describe("React icons", () => {
  it("uses lucide-react instead of inline svg icons", () => {
    for (const { name, text } of files) {
      if (INLINE_SVG_ALLOWED.has(name) || !name.endsWith(".tsx")) continue;
      expect(text, name).not.toContain("<svg");
    }
  });

  it("uses lucide-react instead of text glyphs as icons", () => {
    const glyphOnlyLine = new RegExp(`^\\s*[${GLYPHS}]\\s*$`, "m");
    // A label that is a glyph and nothing else, or textContent that starts with one ("⚙ Customize").
    const glyphLabel = new RegExp(`label\\s*=\\s*["'][${GLYPHS}]["']|textContent\\s*=\\s*["'][${GLYPHS}]`);
    // A glyph alone in an element or a string literal: `>⌕<`, `? "☾" : "☀"`.
    const glyphElement = new RegExp(`>[${GLYPHS}]<|\\? ["'][${GLYPHS}]["'] :`);
    for (const { name, text } of files) {
      expect(text, name).not.toMatch(glyphOnlyLine);
      expect(text, name).not.toMatch(glyphLabel);
      expect(text, name).not.toMatch(glyphElement);
    }
  });
});
