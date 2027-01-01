import { describe, expect, it } from "vitest";

import { bracketProblem, buildTagTree, parseTwList, stringifyTwList } from "./shared-tags";

describe("tag lists", () => {
  it("reads back the names it wrote, brackets included", () => {
    const names = ["a", "b c", "[x] y", "x [y]", "a]]b", "a]]b c", "tab\tname", "a\u00a0b", "[[a b]]"];
    expect(parseTwList(stringifyTwList(names))).toEqual(names);
    expect(names.filter(bracketProblem)).toEqual([]);
  });

  it("knows the names that a list cannot hold", () => {
    for (const name of ["a]] b", "[[a]]"]) expect(bracketProblem(name)).toBe("A tag cannot hold these brackets.");
  });
});

describe("hierarchical tag tree", () => {
  it("aggregates descendants under parent tags", () => {
    const tree = buildTagTree(
      new Map([
        ["MyTag", ["One"]],
        ["MyTag/Other Tag", ["Two", "Three"]],
        ["MyTag/Other Tag/Deep", ["Three"]],
      ]),
    );

    expect(tree).toHaveLength(1);
    expect(tree[0].path).toBe("MyTag");
    expect(tree[0].totalCount).toBe(3);
    expect(tree[0].children[0].path).toBe("MyTag/Other Tag");
    expect(tree[0].children[0].totalCount).toBe(2);
    expect(tree[0].children[0].children[0].path).toBe("MyTag/Other Tag/Deep");
    expect(tree[0].children[0].children[0].totalCount).toBe(1);
  });
});
