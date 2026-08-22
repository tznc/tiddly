import { describe, expect, it } from "vitest";

import { diffLines, groupDiffLines } from "./diff";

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

describe("groupDiffLines", () => {
  it("merges consecutive same-op lines into one hunk", () => {
    const hunks = groupDiffLines([
      { op: "equal", text: "one" },
      { op: "insert", text: "two" },
      { op: "insert", text: "two-and-a-half" },
      { op: "equal", text: "three" },
    ]);
    expect(hunks).toEqual([
      { op: "equal", text: "one" },
      { op: "insert", text: "two\ntwo-and-a-half" },
      { op: "equal", text: "three" },
    ]);
  });

  it("keeps adjacent different-op lines as separate hunks", () => {
    const hunks = groupDiffLines([
      { op: "delete", text: "old" },
      { op: "insert", text: "new" },
    ]);
    expect(hunks).toEqual([
      { op: "delete", text: "old" },
      { op: "insert", text: "new" },
    ]);
  });

  it("returns an empty array for no lines", () => {
    expect(groupDiffLines([])).toEqual([]);
  });
});
