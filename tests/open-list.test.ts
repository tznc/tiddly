import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: {
    renderTiddler(outputType: string, title: string, options: { variables: Record<string, string> }): string;
  };
};

const templateTiddler = (fileName: string): Record<string, string> => {
  const source = readFileSync(path.join(__dirname, "../src/wiki/template/tiddlers", fileName), "utf8");
  const split = source.indexOf("\n\n");
  const header = source.slice(0, split).split("\n");
  const fields = Object.fromEntries(header.map((line) => line.split(/:\s?(.*)/s).slice(0, 2)));
  return { ...fields, text: source.slice(split + 2) };
};

let tw: Tw;

beforeAll(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  const open = ["$:/plugins/tiddly-app-trash/ui/TrashView", "$:/SiteTitle", "My note"];
  tw.preloadTiddlers = [
    templateTiddler("$__core_ui_SideBar_Open.tid"),
    templateTiddler("$__plugins_tiddly-trash_ui_TrashView.tid"),
    { title: "My note", caption: "Another name", text: "" },
    { title: "$:/TestList", list: open.map((title) => `[[${title}]]`).join(" ") },
  ];
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

/** @vitest-environment node (boots real TiddlyWiki with the app's Open list) */
describe("sidebar Open list", () => {
  it("names app pages by caption and everything else by title", () => {
    const html = tw.wiki.renderTiddler("text/html", "$:/core/ui/SideBar/Open", {
      variables: { "tv-story-list": "$:/TestList", "tv-history-list": "$:/HistoryList" },
    });
    const names = [...html.matchAll(/<a [^>]*>(.*?)<\/a>/gs)].map((match) => match[1]);
    expect(names).toEqual(["Trash", "$:/SiteTitle", "My note"]);
  });
});
