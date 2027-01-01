// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const EDITOR_BODY = "$:/plugins/tiddly-app-editor/ViewTemplateBody";
const filterText = readFileSync(path.join(__dirname, "tiddlers", "ViewTemplateBodyFilter.tid"), "utf8")
  .split("\n\n")
  .slice(1)
  .join("\n\n");

type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: { addTiddler(fields: Record<string, string>): void; filterTiddlers(filter: string, widget: unknown): string[] };
  rootWidget: { makeFakeWidgetWithVariables(variables: Record<string, string>): unknown };
};

describe("tiddly-editor ViewTemplateBodyFilter", () => {
  let tw: Tw;

  beforeAll(async () => {
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    tw.wiki.addTiddler({ title: "Note", text: "hello" });
  });

  const templateFor = (title: string) =>
    tw.wiki.filterTiddlers(filterText, tw.rootWidget.makeFakeWidgetWithVariables({ currentTiddler: title }));

  it("renders shadow UI tiddlers such as $:/ControlPanel with the core template", () => {
    expect(templateFor("$:/ControlPanel")).toEqual([]);
  });

  it("keeps the rich editor for user tiddlers", () => {
    expect(templateFor("Note")).toEqual([EDITOR_BODY]);
  });

  it("keeps the rich editor for a tiddler on disk that overrides a shadow, like the seeded GettingStarted", () => {
    tw.wiki.addTiddler({ title: "$:/SiteTitle", text: "My notes" });
    expect(templateFor("$:/SiteTitle")).toEqual([EDITOR_BODY]);
  });
});
