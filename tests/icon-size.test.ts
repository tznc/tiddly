import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = path.join(process.cwd(), "src");

const sources = fs
  .readdirSync(srcDir, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.(tsx?|css|tid)$/.test(name) && !name.includes(".generated") && !/\.test\.tsx?$/.test(name))
  .map((name) => ({ name, text: fs.readFileSync(path.join(srcDir, name), "utf8") }));

const matches = (ext: RegExp, find: (text: string) => string[]) =>
  sources.filter(({ name }) => ext.test(name)).flatMap(({ name, text }) => find(text).map((hit) => `${name}: ${hit}`));

const lucideNames = (text: string) =>
  [...text.matchAll(/import \{([^}]*)\} from "lucide-react"/g)].flatMap(([, names]) =>
    names
      .split(",")
      .map((name) =>
        name
          .trim()
          .replace(/^type /, "")
          .split(" as ")
          .pop(),
      )
      .filter(Boolean),
  );

const SIZE_CLASS = /["'`\s:](?:!?)(?:size|w|h|min-w|min-h|stroke)-[\w[(.]/;

/* Every icon is --icon-size (src/theme.css). To change an icon's size, change the token. */
describe("icon size", () => {
  it("sets no size or stroke width on a lucide icon", () => {
    const odd = matches(/\.tsx$/, (text) => {
      const names = lucideNames(text);
      if (names.length === 0) return [];
      return [...text.matchAll(new RegExp(`<(?:${names.join("|")})\\b[^>]*>`, "g"))]
        .map(([tag]) => tag)
        .filter((tag) => /\s(?:size|width|height|strokeWidth|absoluteStrokeWidth)=/.test(tag) || SIZE_CLASS.test(tag));
    });
    expect(odd).toEqual([]);
  });

  it("sets no icon size through a parent's classes", () => {
    const odd = matches(/\.tsx?$/, (text) =>
      [...text.matchAll(/\S*\[[^\]\s"]*svg\S*\]:!?(?:size|w|h)-\S+/g)].map(([token]) => token),
    );
    expect(odd).toEqual([]);
  });

  it("sizes icons in one stylesheet rule only", () => {
    const rules = matches(/\.css$/, (text) =>
      [...text.matchAll(/([^{}]*svg[^{}]*)\{([^}]*)\}/g)]
        .filter(([, , body]) => /(^|[\s;])(width|height|stroke-width):/.test(body))
        .map(([, selector]) => selector.replace(/\/\*[\s\S]*?\*\//g, "").trim()),
    );
    expect(rules).toEqual(['theme.css: svg.lucide,\nsvg.tc-image-button:is([width="22pt"], [width="16px"])']);
  });

  it("transcludes image tiddlers at their default size", () => {
    const odd = matches(/\.tid$/, (text) =>
      [...text.matchAll(/\{\{[^}]*\/images\/[^}|]*\|[^}]*\}\}|size:"(?!16px")[^"]*"/g)].map(([hit]) => hit),
    );
    expect(odd).toEqual([]);
  });
});
