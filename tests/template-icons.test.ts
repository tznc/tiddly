import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const templateDir = path.join(process.cwd(), "src/wiki/template/tiddlers");
const coreImagesDir = path.join(process.cwd(), "node_modules/tiddlywiki/core/images");
const LUCIDE_GROUP = '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';

const templates = fs
  .readdirSync(templateDir)
  .filter((name) => name.endsWith(".tid"))
  .map((name) => ({ name, text: fs.readFileSync(path.join(templateDir, name), "utf8") }));

const isImage = (text: string) => /^tags: .*\$:\/tags\/Image/m.test(text);

describe("template icons", () => {
  it("draws every first-party image as a lucide wikitext svg", () => {
    const images = templates.filter(({ text }) => isImage(text));
    expect(images.length).toBeGreaterThan(0);
    for (const { name, text } of images) {
      expect(text, name).not.toMatch(/^type: image\/svg\+xml/m);
      expect(text, name).toContain('viewBox="0 0 24 24"');
      expect(text, name).toContain(LUCIDE_GROUP);
    }
  });

  it("keeps svg markup in image tiddlers only", () => {
    for (const { name, text } of templates.filter(({ text }) => !isImage(text))) {
      expect(text, name).not.toContain("<svg");
    }
  });

  it("only transcludes core images that exist", () => {
    const core = new Set(fs.readdirSync(coreImagesDir).map((name) => name.replace(/\.tid$/, "")));
    for (const { name, text } of templates) {
      for (const [, image] of text.matchAll(/\$:\/core\/images\/([a-z0-9-]+)/g)) {
        expect(core.has(image), `${name}: ${image}`).toBe(true);
      }
    }
  });
});
