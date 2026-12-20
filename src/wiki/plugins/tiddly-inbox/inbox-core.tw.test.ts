// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { listInboxTitles, type InboxWiki } from "./inbox-core";

const require = createRequire(import.meta.url);

type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: InboxWiki & { addTiddler(fields: Record<string, string>): void; readPluginInfo(): void; registerPluginTiddlers(type: string): void; unpackPluginTiddlers(): void };
};

describe("listInboxTitles in a real TiddlyWiki", () => {
  let tw: Tw;

  beforeAll(async () => {
    tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    tw.wiki.addTiddler({
      title: "$:/plugins/test/inbox",
      type: "application/json",
      "plugin-type": "plugin",
      text: JSON.stringify({ tiddlers: { "Shadow Note": { title: "Shadow Note", text: "from plugin" } } }),
    });
    tw.wiki.readPluginInfo();
    tw.wiki.registerPluginTiddlers("plugin");
    tw.wiki.unpackPluginTiddlers();
    tw.wiki.addTiddler({ title: "Note", text: "hello" });
    tw.wiki.addTiddler({ title: "$:/SiteTitle", text: "My wiki" });
    tw.wiki.addTiddler({ title: "Draft of 'Note'", "draft.of": "Note", "draft.title": "Note", text: "wip" });
  });

  it("lists only real user tiddlers: no shadow, system or draft tiddlers", () => {
    expect(listInboxTitles(tw.wiki)).toEqual(["Note"]);
  });
});
