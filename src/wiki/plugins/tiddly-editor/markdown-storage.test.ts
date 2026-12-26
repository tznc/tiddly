import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { convertExisting, SETTING_TITLE, transform } from "./markdown-storage";

const require = createRequire(import.meta.url);

type Wiki = Parameters<typeof transform>[2] &
  Parameters<typeof convertExisting>[0] & { addTiddler(fields: Record<string, string>): void };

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

  it("converts existing wikitext notes that render the same, and keeps the rest", () => {
    wiki.addTiddler({ title: "Old Plain", text: "''old''", tags: "[[Big Plans]]" });
    wiki.addTiddler({ title: "Old Rich", text: "Intro {{Other}}" });
    wiki.addTiddler({ title: "Already Md", text: "# hi", type: "text/x-markdown" });
    wiki.addTiddler({ title: "$:/my/state", text: "''x''" });

    const result = convertExisting(wiki);

    expect(result.converted).toContain("Old Plain");
    expect(result.kept).toEqual(["Old Rich"]);
    expect(result.converted).not.toContain("Already Md");
    expect(result.converted).not.toContain("$:/my/state");
    expect(wiki.getTiddlerText("Old Plain")).toBe("**old**");
    expect(wiki.getTiddler("Old Plain")?.fields.type).toBe("text/x-markdown");
    expect(wiki.getTiddler("Old Plain")?.fields.tags).toEqual(["Big Plans"]);
    expect(wiki.getTiddlerText("Old Rich")).toBe("Intro {{Other}}");
  });

  it("keeps a note whose rendering throws as it is, and converts the rest", () => {
    wiki.addTiddler({ title: "Broken", text: "''broken''" });
    wiki.addTiddler({ title: "Fine", text: "''fine''" });
    const failing = Object.create(wiki) as Wiki;
    failing.renderText = (outputType, textType, text) => {
      if (text.includes("broken")) throw new Error("widget failed");
      return wiki.renderText(outputType, textType, text);
    };

    const result = convertExisting(failing);

    expect(result.converted).toContain("Fine");
    expect(result.converted).not.toContain("Broken");
    expect(result.kept).toContain("Broken");
    expect(wiki.getTiddlerText("Broken")).toBe("''broken''");
    expect(wiki.getTiddlerText("Fine")).toBe("**fine**");
  });
});
