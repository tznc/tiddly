import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = path.join(process.cwd(), "src");
const CANVAS_EDGE_DRAWING = "wiki/plugins/tiddly-canvas/canvas-surface.tsx";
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
      if (name === CANVAS_EDGE_DRAWING || !name.endsWith(".tsx")) continue;
      expect(text, name).not.toContain("<svg");
    }
  });

  it("uses lucide-react instead of text glyphs as icons", () => {
    const glyphOnlyLine = new RegExp(`^\\s*[${GLYPHS}]\\s*$`, "m");
    const glyphOnlyLabelOrLeadingTextContent = new RegExp(
      `label\\s*=\\s*["'][${GLYPHS}]["']|textContent\\s*=\\s*["'][${GLYPHS}]`,
    );
    const glyphAloneInElementOrTernary = new RegExp(`>[${GLYPHS}]<|\\? ["'][${GLYPHS}]["'] :`);
    for (const { name, text } of files) {
      expect(text, name).not.toMatch(glyphOnlyLine);
      expect(text, name).not.toMatch(glyphOnlyLabelOrLeadingTextContent);
      expect(text, name).not.toMatch(glyphAloneInElementOrTernary);
    }
  });

  it("uses lucide-react instead of emoji as icons", () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]|\\u\{1F[0-9A-F]{3}\}/u;
    for (const { name, text } of files) expect(text, name).not.toMatch(emoji);
  });
});
