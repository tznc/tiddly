import { describe, expect, it } from "vitest";

import { filterSlashItems, isReadonlyEditor, nextSlashIndex, parseStoredTextToDoc, serializeEditorContent } from "./Editor";

describe("tiddly-editor slash helpers", () => {
  it("filters slash items by case-insensitive contains", () => {
    const items = filterSlashItems("HEAd");
    expect(items.some((item) => item.title === "Heading 1")).toBe(true);
  });

  it("wraps slash keyboard selection", () => {
    expect(nextSlashIndex(0, "ArrowUp", 3)).toBe(2);
    expect(nextSlashIndex(2, "ArrowDown", 3)).toBe(0);
  });
});

describe("tiddly-editor mode predicates", () => {
  it("detects editor readonly field", () => {
    expect(isReadonlyEditor({ "editor.readonly": "yes" })).toBe(true);
    expect(isReadonlyEditor({ "editor.readonly": "no" })).toBe(false);
    expect(isReadonlyEditor(undefined)).toBe(false);
  });
});

describe("tiddly-editor serialization", () => {
  it("serializes markdown headings and paragraphs", () => {
    const markdown = serializeEditorContent({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Title" }] },
        { type: "paragraph", content: [{ type: "text", text: "Body" }] },
      ],
    });

    expect(markdown).toContain("## Title");
    expect(markdown).toContain("Body");
  });

  it("preserves wiki block-like paragraph islands", () => {
    const markdown = serializeEditorContent({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "<$data $tiddler=\"A\" />" }] },
      ],
    });

    expect(markdown).toContain("<$data $tiddler=\"A\" />");
  });

  it("parses markdown-ish text into editor doc", () => {
    const doc = parseStoredTextToDoc("# Head\n\nBody");
    expect(doc.type).toBe("doc");
    expect(doc.content?.[0]?.type).toBe("heading");
    expect(doc.content?.[1]?.type).toBe("paragraph");
  });
});
