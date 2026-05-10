import { describe, expect, it } from "vitest";

import { findExistingUntitledDraftTitle } from "./quick-capture";
import { toPlainSnippet } from "./snippet";

function makeWiki(tiddlers: Record<string, Record<string, unknown>>) {
  return {
    filterTiddlers(_filter: string): string[] {
      return Object.entries(tiddlers)
        .filter(([, fields]) => fields["draft.of"] != null)
        .map(([title]) => title);
    },
    getTiddler(title: string) {
      const fields = tiddlers[title];
      if (!fields) return undefined;
      return { fields };
    },
  };
}

describe("tiddly-cmdk new note flow", () => {
  it("returns null when no untitled draft exists", () => {
    const wiki = makeWiki({
      "Draft of 'Daily'": { "draft.of": "Daily", "draft.title": "Daily" },
      Project: { text: "hello" },
    });
    expect(findExistingUntitledDraftTitle(wiki)).toBeNull();
  });

  it("finds an existing untitled draft", () => {
    const wiki = makeWiki({
      "Draft of 'Untitled'": { "draft.of": "", "draft.title": "Untitled" },
      "Draft of 'Daily'": { "draft.of": "Daily", "draft.title": "Daily" },
    });
    expect(findExistingUntitledDraftTitle(wiki)).toBe("Draft of 'Untitled'");
  });

  it("supports custom untitled base titles", () => {
    const wiki = makeWiki({
      "Draft of 'Quick Capture'": { "draft.of": "", "draft.title": "Quick Capture" },
    });
    expect(findExistingUntitledDraftTitle(wiki, "Quick Capture")).toBe("Draft of 'Quick Capture'");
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
