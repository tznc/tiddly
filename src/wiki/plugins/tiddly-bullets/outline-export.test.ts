import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

import { docsRender } from "../../../lib/api";
import { buildDocRequest, type DocWiki } from "../tiddly-docs/assemble";

const require = createRequire(import.meta.url);

type Tw = {
  browser?: boolean;
  boot: { argv: string[]; boot(done: () => void): void };
  modules: {
    define(title: string, moduleType: string, text: string): void;
    execute(title: string): { widget: { prototype: { widgetClasses?: object } } };
  };
  wiki: DocWiki & { addTiddler(fields: object): void };
};

const bootWiki = async (): Promise<Tw> => {
  vi.stubGlobal("window", undefined);
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  tw.browser = true;
  const { widgetClasses } = tw.modules.execute("$:/core/modules/widgets/widget.js").widget.prototype;
  const text = execFileSync(
    "node_modules/.bin/esbuild",
    [
      "src/wiki/plugins/tiddly-bullets/index.tsx",
      "--bundle",
      "--format=cjs",
      "--jsx=automatic",
      "--external:$:/core/modules/widgets/widget.js",
      "--log-level=error",
    ],
    { maxBuffer: 1e8 },
  ).toString();
  tw.wiki.addTiddler({ title: "$:/test/bullets.js" });
  tw.modules.define("$:/test/bullets.js", "library", text);
  Object.assign(widgetClasses!, tw.modules.execute("$:/test/bullets.js"));
  return tw;
};

describe("exporting an outline", () => {
  it("writes every line of the outline as a nested list, in order", async () => {
    const tw = await bootWiki();
    for (const tiddler of [
      {
        title: "Plan",
        text: "Before.\n\n<$tiddly-bullets-outline/>\n\nAfter.",
        list: "Alpha [[Second *thing*]] Untitled",
      },
      { title: "Alpha", list: "Beta Gamma", text: "A page's own text" },
      { title: "Beta", "outline-done": "yes" },
      { title: "Gamma", "outline-collapsed": "yes", list: "Delta" },
      { title: "Delta" },
      { title: "Second *thing*" },
      { title: "Untitled", list: "<b>" },
      { title: "<b>" },
    ]) {
      tw.wiki.addTiddler(tiddler);
    }
    (globalThis as { $tw?: Tw }).$tw = tw;

    const request = buildDocRequest(tw.wiki, "Plan");
    expect(request.sections.map((section) => section.source).join("")).toBe(
      "<p>Before.</p><ul><li>Alpha<ul><li><s>Beta</s></li><li>Gamma<ul><li>Delta</li></ul></li></ul></li>" +
        "<li>Second *thing*</li><li><ul><li>&lt;b&gt;</li></ul></li></ul><p>After.</p>",
    );
    const markdown = await docsRender(request, "markdown");
    expect(markdown).toMatch(/- Alpha\n\s+- ~~Beta~~\n\s+- Gamma\n\s+- Delta\n- Second \\\*thing\\\*/);
  }, 60000);

  it.each([
    ["writes a list for an outline that ends the note", "Alpha", "Only this.\n\n- Alpha"],
    ["adds nothing for an outline with no lines", "", "Only this."],
  ])(
    "%s",
    async (_name, list, expected) => {
      const tw = await bootWiki();
      tw.wiki.addTiddler({ title: "Note", text: "Only this.\n\n<$tiddly-bullets-outline/>\n", list });
      tw.wiki.addTiddler({ title: "Alpha" });
      (globalThis as { $tw?: Tw }).$tw = tw;
      const markdown = await docsRender(buildDocRequest(tw.wiki, "Note"), "markdown");
      expect(markdown.replace(/^---\n[\s\S]*?\n---\n/, "").trim()).toBe(expected);
    },
    60000,
  );
});
