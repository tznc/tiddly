import { describe, expect, it } from "vitest";
import type { Editor as TiptapEditor } from "@tiptap/core";

import { filterSlashItems, isReadonlyEditor, nextSlashIndex, SLASH_ITEMS } from "./Editor";
import { isTableToolbarActive } from "./TableToolbar";

describe("tiddly-editor slash helpers", () => {
  it("filters slash items by case-insensitive contains", () => {
    const items = filterSlashItems("HEAd");
    expect(items.some((item) => item.title === "Heading 1")).toBe(true);
  });

  it("wraps slash keyboard selection", () => {
    expect(nextSlashIndex(0, "ArrowUp", 3)).toBe(2);
    expect(nextSlashIndex(2, "ArrowDown", 3)).toBe(0);
  });

  it("exposes slash commands for link, image, table, and asset embeds", () => {
    const ids = SLASH_ITEMS.map((item) => item.id);
    expect(ids).toContain("link");
    expect(ids).toContain("image");
    expect(ids).toContain("table");
    expect(ids).toContain("asset");
  });
});

describe("tiddly-editor mode predicates", () => {
  it("detects editor readonly field", () => {
    expect(isReadonlyEditor({ "editor.readonly": "yes" })).toBe(true);
    expect(isReadonlyEditor({ "editor.readonly": "no" })).toBe(false);
    expect(isReadonlyEditor(undefined)).toBe(false);
  });
});

function fakeEditor(overrides: Partial<{ isEditable: boolean; activeNode: string }>): TiptapEditor {
  const { isEditable = true, activeNode = "table" } = overrides;
  return {
    isEditable,
    isActive: (name: string) => name === activeNode,
  } as unknown as TiptapEditor;
}

describe("table floating toolbar", () => {
  it("shows only when the selection is inside a table", () => {
    expect(isTableToolbarActive(fakeEditor({ activeNode: "table" }))).toBe(true);
    expect(isTableToolbarActive(fakeEditor({ activeNode: "paragraph" }))).toBe(false);
  });

  it("stays hidden on a readonly editor even inside a table", () => {
    expect(isTableToolbarActive(fakeEditor({ isEditable: false, activeNode: "table" }))).toBe(false);
  });
});
