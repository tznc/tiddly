import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { SETTING_TITLE, transform } from "./markdown-storage";

const require = createRequire(import.meta.url);

type Wiki = Parameters<typeof transform>[2] & { addTiddler(fields: Record<string, string>): void };

let wiki: Wiki;

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as { boot: { argv: string[]; boot(cb: () => void): void }; wiki: Wiki };
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  wiki = tw.wiki;
});

/** @vitest-environment node (boots real TiddlyWiki with its Markdown plugin) */
describe("markdown-storage save transform", () => {
  it("leaves every tiddler alone while the setting is off", () => {
    expect(transform("Note", { title: "Note", text: "''b''" }, wiki)).toBeNull();
    wiki.addTiddler({ title: SETTING_TITLE, text: "no" });
    expect(transform("Note", { title: "Note", text: "''b''" }, wiki)).toBeNull();
  });

  it("stores convertible wikitext as Markdown while the setting is on", () => {
    wiki.addTiddler({ title: SETTING_TITLE, text: "yes" });
    expect(transform("Note", { title: "Note", text: "''b''" }, wiki)).toEqual({
      title: "Note",
      text: "**b**",
      type: "text/x-markdown",
    });
    expect(transform("Note", { title: "Note", text: "{{Other}}" }, wiki)).toBeNull();
  });
});
