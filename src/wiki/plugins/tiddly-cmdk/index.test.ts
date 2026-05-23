import { describe, expect, it } from "vitest";

import { findExistingUntitledTitle } from "./quick-capture";
import { toPlainSnippet } from "./snippet";

function makeWiki(titles: string[]) {
  return {
    filterTiddlers(): string[] {
      return titles;
    },
  };
}

describe("tiddly-cmdk new note flow", () => {
  it("returns null when no untitled note exists", () => {
    const wiki = makeWiki(["Daily", "Project"]);
    expect(findExistingUntitledTitle(wiki)).toBeNull();
  });

  it("finds an existing untitled note", () => {
    const wiki = makeWiki(["Untitled", "Daily"]);
    expect(findExistingUntitledTitle(wiki)).toBe("Untitled");
  });

  it("supports custom untitled base titles", () => {
    const wiki = makeWiki(["Quick Capture"]);
    expect(findExistingUntitledTitle(wiki, "Quick Capture")).toBe("Quick Capture");
  });
});

describe("toPlainSnippet", () => {
  it("unescapes escaped brackets and flattens wiki links", () => {
    expect(toPlainSnippet("and \\[\\[Vector Indexing\\]\\].")).toBe("and Vector Indexing.");
  });

  it("uses the display part from piped wiki links", () => {
    expect(toPlainSnippet("[[Readable Label|ActualTarget]]")).toBe("Readable Label");
  });

  it("strips common inline formatting markers", () => {
    expect(toPlainSnippet("''bold'' //italics// __under__ ~~strike~~")).toBe(
      "bold italics under strike",
    );
  });
});
