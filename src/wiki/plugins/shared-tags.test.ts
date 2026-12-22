import { describe, expect, it } from "vitest";

import { buildTagTree } from "./shared-tags";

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
