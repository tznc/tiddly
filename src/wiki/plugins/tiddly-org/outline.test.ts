import { describe, expect, it } from "vitest";
import { type OutlineEdit, moveSubtree, shiftHeading } from "./outline";

const DOC = ["* A", "text a", "** A1", "* B", "** B1", "b1 text", "* C"];

/** Applies an edit to a copy of `lines`. */
const apply = (lines: string[], edit: OutlineEdit | null) => {
  if (!edit) return null;
  const out = [...lines];
  out.splice(edit.start, edit.end - edit.start, ...edit.lines);
  return { lines: out, cursor: edit.cursor };
};

describe("moveSubtree", () => {
  it("swaps a subtree with the previous sibling", () => {
    expect(apply(DOC, moveSubtree(DOC, 3, -1))).toEqual({
      lines: ["* B", "** B1", "b1 text", "* A", "text a", "** A1", "* C"],
      cursor: 0,
    });
  });

  it("swaps a subtree with the next sibling, keeping the cursor on its line", () => {
    expect(apply(DOC, moveSubtree(DOC, 1, 1))).toEqual({
      lines: ["* B", "** B1", "b1 text", "* A", "text a", "** A1", "* C"],
      cursor: 4,
    });
  });

  it("does not move past the first or last sibling", () => {
    expect(moveSubtree(DOC, 0, -1)).toBeNull();
    expect(moveSubtree(DOC, 6, 1)).toBeNull();
    expect(moveSubtree(DOC, 2, -1)).toBeNull();
    expect(moveSubtree(DOC, 4, 1)).toBeNull();
  });

  it("keeps the document's final newline at the end", () => {
    const doc = ["* A", "* B", ""];
    expect(apply(doc, moveSubtree(doc, 1, -1))?.lines).toEqual([
      "* B",
      "* A",
      "",
    ]);
  });

  it("ignores text before the first heading", () => {
    expect(moveSubtree(["intro", "* A"], 0, 1)).toBeNull();
  });
});

describe("shiftHeading", () => {
  it("demotes and promotes the heading the cursor is in", () => {
    expect(apply(DOC, shiftHeading(DOC, 1, 1))).toEqual({
      lines: ["** A", ...DOC.slice(1)],
      cursor: 1,
    });
    expect(apply(DOC, shiftHeading(DOC, 4, -1))?.lines[4]).toBe("* B1");
  });

  it("does not promote a top-level heading", () => {
    expect(shiftHeading(DOC, 0, -1)).toBeNull();
  });
});
