import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const templateDir = path.join(process.cwd(), "src/wiki/template/tiddlers");
const LUCIDE_GROUP =
  '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';

const templates = fs
  .readdirSync(templateDir)
  .filter((name) => name.endsWith(".tid"))
  .map((name) => ({ name, text: fs.readFileSync(path.join(templateDir, name), "utf8") }));

const withoutTitle = (text: string) => text.replace(/^title: .*$/m, "");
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

  it("draws first-party buttons with lucide images, not TiddlyWiki's stock ones", () => {
    // A stock image that the template redraws is a lucide one.
    const redrawn = templates
      .filter(({ text }) => isImage(text))
      .map(({ text }) => text.match(/^title: (.*)$/m)?.[1] ?? "");
    for (const { name, text } of templates) {
      const stock = redrawn.reduce((rest, title) => rest.replaceAll(`{{${title}}}`, ""), withoutTitle(text));
      expect(stock, name).not.toContain("$:/core/images/");
    }
  });
});
