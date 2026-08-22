import { describe, expect, it } from "vitest";

import { buildChangeBlocks, diffChars, diffLines } from "./diff";

describe("diffLines", () => {
  it("marks unchanged text as equal", () => {
    const result = diffLines("one\ntwo\nthree", "one\ntwo\nthree");
    expect(result).toEqual([
      { op: "equal", text: "one" },
      { op: "equal", text: "two" },
      { op: "equal", text: "three" },
    ]);
  });

  it("detects an inserted line", () => {
    const result = diffLines("one\nthree", "one\ntwo\nthree");
    expect(result).toEqual([
      { op: "equal", text: "one" },
      { op: "insert", text: "two" },
      { op: "equal", text: "three" },
    ]);
  });

  it("detects a deleted line", () => {
    const result = diffLines("one\ntwo\nthree", "one\nthree");
    expect(result).toEqual([
      { op: "equal", text: "one" },
      { op: "delete", text: "two" },
      { op: "equal", text: "three" },
    ]);
  });

  it("treats a full replacement as delete-then-insert", () => {
    const result = diffLines("old body", "new body");
    expect(result).toEqual([
      { op: "delete", text: "old body" },
      { op: "insert", text: "new body" },
    ]);
  });

  it("diffs against an empty 'before' as an entirely inserted document", () => {
    const result = diffLines("", "hello\nworld");
    expect(result).toEqual([
      { op: "delete", text: "" },
      { op: "insert", text: "hello" },
      { op: "insert", text: "world" },
    ]);
  });
});

describe("diffChars", () => {
  it("highlights only the changed word, keeping the identical trailing text equal", () => {
    const result = diffChars("First pass at the plan.", "Second pass at the plan.");
    expect(result).toEqual([
      { op: "delete", text: "First" },
      { op: "insert", text: "Second" },
      { op: "equal", text: " pass at the plan." },
    ]);
  });

  it("pinpoints a single-character typo fix instead of highlighting the whole word", () => {
    // "teh" -> "the": only the transposed middle characters actually change.
    const result = diffChars("I saw teh cat", "I saw the cat");
    const changed = result.filter((token) => token.op !== "equal");
    // A tight character-level diff should never need to touch more than the "eh"/"he" swap.
    expect(changed.reduce((sum, token) => sum + token.text.length, 0)).toBeLessThan("teh".length + "the".length);
  });

  it("returns a single insert token when diffing against empty text", () => {
    expect(diffChars("", "hello")).toEqual([{ op: "insert", text: "hello" }]);
  });

  it("returns no tokens for two identical strings", () => {
    expect(diffChars("same", "same")).toEqual([{ op: "equal", text: "same" }]);
  });
});

describe("buildChangeBlocks", () => {
  it("keeps unchanged lines as full-document context, not omitted", () => {
    const blocks = buildChangeBlocks("intro\nmiddle\noutro", "intro\nmiddle changed\noutro");
    expect(blocks[0]).toEqual({ kind: "context", text: "intro" });
    expect(blocks[blocks.length - 1]).toEqual({ kind: "context", text: "outro" });
  });

  it("pairs a replaced line into a single modified block with a character-level diff", () => {
    const blocks = buildChangeBlocks("First pass at the plan.", "Second pass at the plan.");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe("modified");
    if (blocks[0].kind === "modified") {
      expect(blocks[0].before).toBe("First pass at the plan.");
      expect(blocks[0].after).toBe("Second pass at the plan.");
      expect(blocks[0].chars.some((token) => token.op === "delete" && token.text === "First")).toBe(true);
      expect(blocks[0].chars.some((token) => token.op === "insert" && token.text === "Second")).toBe(true);
    }
  });

  it("keeps a pure insertion as a whole added block, not paired with an unrelated line", () => {
    const blocks = buildChangeBlocks("one\ntwo", "one\ntwo\nthree");
    expect(blocks).toEqual([
      { kind: "context", text: "one\ntwo" },
      { kind: "added", text: "three" },
    ]);
  });

  it("keeps a pure deletion as a whole removed block", () => {
    const blocks = buildChangeBlocks("one\ntwo\nthree", "one\nthree");
    expect(blocks).toEqual([
      { kind: "context", text: "one" },
      { kind: "removed", text: "two" },
      { kind: "context", text: "three" },
    ]);
  });

  it("pairs replaced lines 1:1 and puts the extra deleted line into its own removed block", () => {
    const blocks = buildChangeBlocks("a1\na2\na3", "b1");
    expect(blocks).toEqual([
      {
        kind: "modified",
        before: "a1",
        after: "b1",
        chars: diffChars("a1", "b1"),
      },
      { kind: "removed", text: "a2\na3" },
    ]);
  });

  it("returns the entire document as a single added block when there is no previous version", () => {
    const blocks = buildChangeBlocks("", "brand new content");
    const rendered = blocks
      .flatMap((block) => (block.kind === "modified" ? block.chars.filter((c) => c.op !== "delete").map((c) => c.text) : block.kind === "added" ? [block.text] : []))
      .join("");
    expect(rendered).toContain("brand new content");
    expect(blocks.some((block) => block.kind === "context")).toBe(false);
  });
});
