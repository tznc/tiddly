import { describe, expect, it } from "vitest";

import {
  OUTLINE_COLLAPSED_FIELD,
  OUTLINE_COLLAPSED_VALUE,
  OUTLINE_DONE_FIELD,
  OUTLINE_DONE_VALUE,
  OUTLINE_PARENT_FIELD,
  ROOT_ID,
  buildTreeFromTiddlers,
  collectReachableTitles,
  createTree,
  diffTrees,
  getChildren,
  getSubtreeIds,
  getVisibleFlatList,
  indentNode,
  insertChild,
  insertSiblingAfter,
  moveNodeDown,
  moveNodeUp,
  nextUntitledPageTitle,
  outdentNode,
  removeSubtree,
  renameNode,
  toggleCollapsed,
  toggleDone,
  treeToTiddlerPatches,
  swapAdjacent,
} from "./bullets-core";

describe("nextUntitledPageTitle", () => {
  it("returns 'Untitled' when free", () => {
    expect(nextUntitledPageTitle(new Set())).toBe("Untitled");
  });

  it("finds the first free numbered variant", () => {
    expect(nextUntitledPageTitle(new Set(["Untitled"]))).toBe("Untitled 2");
    expect(nextUntitledPageTitle(new Set(["Untitled", "Untitled 2", "Untitled 3"]))).toBe("Untitled 4");
  });
});

describe("insertChild / insertSiblingAfter", () => {
  it("inserts a first child under the root", () => {
    const tree = insertChild(createTree(), ROOT_ID, "Alpha");
    expect(getChildren(tree, ROOT_ID)).toEqual(["Alpha"]);
    expect(tree.Alpha).toMatchObject({ id: "Alpha", parent: ROOT_ID, children: [] });
  });

  it("inserts a sibling right after the given node", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, ROOT_ID, "Gamma");
    tree = insertSiblingAfter(tree, "Alpha", "Beta");
    expect(getChildren(tree, ROOT_ID)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(tree.Beta.parent).toBe(ROOT_ID);
  });

  it("inserts nested children under a non-root parent", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, "Alpha", "Child one");
    tree = insertChild(tree, "Alpha", "Child two");
    expect(getChildren(tree, "Alpha")).toEqual(["Child one", "Child two"]);
    expect(tree["Child one"].parent).toBe("Alpha");
  });

  it("throws when inserting a sibling after an unknown node", () => {
    expect(() => insertSiblingAfter(createTree(), "missing", "x")).toThrow();
  });
});

describe("renameNode", () => {
  it("changes a node's id while preserving position and children", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, "Alpha", "Child");
    tree = renameNode(tree, "Alpha", "Launch checklist");
    expect(tree.Alpha).toBeUndefined();
    expect(tree["Launch checklist"]).toBeDefined();
    expect(getChildren(tree, ROOT_ID)).toEqual(["Launch checklist"]);
    expect(getChildren(tree, "Launch checklist")).toEqual(["Child"]);
    expect(tree.Child.parent).toBe("Launch checklist");
  });

  it("is a no-op when the new title is already taken", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, ROOT_ID, "Beta");
    const result = renameNode(tree, "Alpha", "Beta");
    expect(result).toBe(tree);
  });

  it("is a no-op when renaming to the same title", () => {
    const tree = insertChild(createTree(), ROOT_ID, "Alpha");
    expect(renameNode(tree, "Alpha", "Alpha")).toBe(tree);
  });
});

describe("indentNode", () => {
  it("nests a node under its preceding sibling", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, ROOT_ID, "Beta");
    tree = indentNode(tree, "Beta");
    expect(getChildren(tree, ROOT_ID)).toEqual(["Alpha"]);
    expect(getChildren(tree, "Alpha")).toEqual(["Beta"]);
    expect(tree.Beta.parent).toBe("Alpha");
  });

  it("is a no-op for the first child (no preceding sibling)", () => {
    const base = insertChild(createTree(), ROOT_ID, "Alpha");
    const tree = indentNode(base, "Alpha");
    expect(tree).toBe(base);
  });

  it("expands a collapsed target parent so the indented node stays visible", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, ROOT_ID, "Beta");
    tree = { ...tree, Alpha: { ...tree.Alpha, collapsed: true } };
    tree = indentNode(tree, "Beta");
    expect(tree.Alpha.collapsed).toBe(false);
  });

  it("appends as the last child when the preceding sibling already has children", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, "Alpha", "Child");
    tree = insertChild(tree, ROOT_ID, "Beta");
    tree = indentNode(tree, "Beta");
    expect(getChildren(tree, "Alpha")).toEqual(["Child", "Beta"]);
  });
});

describe("outdentNode", () => {
  it("moves a node to be the next sibling of its former parent", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, "Alpha", "Child one");
    tree = insertChild(tree, "Alpha", "Child two");
    tree = insertChild(tree, ROOT_ID, "Beta");
    tree = outdentNode(tree, "Child one");
    expect(getChildren(tree, ROOT_ID)).toEqual(["Alpha", "Child one", "Beta"]);
    expect(getChildren(tree, "Alpha")).toEqual(["Child two"]);
    expect(tree["Child one"].parent).toBe(ROOT_ID);
  });

  it("is a no-op for a node already at the top level", () => {
    const base = insertChild(createTree(), ROOT_ID, "Alpha");
    const tree = outdentNode(base, "Alpha");
    expect(tree).toBe(base);
  });

  it("supports outdenting from a depth of three or more", () => {
    let tree = insertChild(createTree(), ROOT_ID, "A");
    tree = insertChild(tree, "A", "B");
    tree = insertChild(tree, "B", "C");
    tree = outdentNode(tree, "C");
    expect(tree.C.parent).toBe("A");
    expect(getChildren(tree, "A")).toEqual(["B", "C"]);
  });
});

describe("moveNodeUp / moveNodeDown", () => {
  function threeSiblings() {
    let tree = insertChild(createTree(), ROOT_ID, "A");
    tree = insertChild(tree, ROOT_ID, "B");
    tree = insertChild(tree, ROOT_ID, "C");
    return tree;
  }

  it("swaps a node with its previous sibling", () => {
    const tree = moveNodeUp(threeSiblings(), "B");
    expect(getChildren(tree, ROOT_ID)).toEqual(["B", "A", "C"]);
  });

  it("swaps a node with its next sibling", () => {
    const tree = moveNodeDown(threeSiblings(), "B");
    expect(getChildren(tree, ROOT_ID)).toEqual(["A", "C", "B"]);
  });

  it("moveNodeUp is a no-op for the first sibling", () => {
    const base = threeSiblings();
    expect(moveNodeUp(base, "A")).toBe(base);
  });

  it("moveNodeDown is a no-op for the last sibling", () => {
    const base = threeSiblings();
    expect(moveNodeDown(base, "C")).toBe(base);
  });
});

describe("swapAdjacent", () => {
  it("swaps the entries at index and index + 1 without mutating the input", () => {
    const list = ["A", "B", "C"];
    expect(swapAdjacent(list, 1)).toEqual(["A", "C", "B"]);
    expect(list).toEqual(["A", "B", "C"]);
  });

  it("returns an unchanged copy when the pair is out of range", () => {
    expect(swapAdjacent(["A", "B"], -1)).toEqual(["A", "B"]);
    expect(swapAdjacent(["A", "B"], 1)).toEqual(["A", "B"]);
  });
});

describe("collapsed / done toggles", () => {
  it("toggleCollapsed flips collapsed state", () => {
    const base = insertChild(createTree(), ROOT_ID, "Alpha");
    const collapsed = toggleCollapsed(base, "Alpha");
    expect(collapsed.Alpha.collapsed).toBe(true);
    expect(toggleCollapsed(collapsed, "Alpha").Alpha.collapsed).toBe(false);
  });

  it("toggleDone flips done state", () => {
    const base = insertChild(createTree(), ROOT_ID, "Alpha");
    const done = toggleDone(base, "Alpha");
    expect(done.Alpha.done).toBe(true);
    expect(toggleDone(done, "Alpha").Alpha.done).toBe(false);
  });
});

describe("getSubtreeIds / removeSubtree", () => {
  function nestedTree() {
    let tree = insertChild(createTree(), ROOT_ID, "A");
    tree = insertChild(tree, "A", "B");
    tree = insertChild(tree, "B", "C");
    tree = insertChild(tree, ROOT_ID, "D");
    return tree;
  }

  it("collects a node and all descendants depth-first", () => {
    expect(getSubtreeIds(nestedTree(), "A")).toEqual(["A", "B", "C"]);
  });

  it("removes a node and its whole subtree, detaching it from its parent, and reports removed ids", () => {
    const { tree, removedIds } = removeSubtree(nestedTree(), "A");
    expect(tree.A).toBeUndefined();
    expect(tree.B).toBeUndefined();
    expect(tree.C).toBeUndefined();
    expect(getChildren(tree, ROOT_ID)).toEqual(["D"]);
    expect(removedIds).toEqual(["A", "B", "C"]);
  });

  it("is a no-op when the node does not exist", () => {
    const base = nestedTree();
    const result = removeSubtree(base, "missing");
    expect(result.tree).toBe(base);
    expect(result.removedIds).toEqual([]);
  });
});

describe("getVisibleFlatList", () => {
  it("flattens the tree in document order with depth", () => {
    let tree = insertChild(createTree(), ROOT_ID, "A");
    tree = insertChild(tree, "A", "A1");
    tree = insertChild(tree, ROOT_ID, "B");
    expect(getVisibleFlatList(tree)).toEqual([
      { id: "A", depth: 0 },
      { id: "A1", depth: 1 },
      { id: "B", depth: 0 },
    ]);
  });

  it("hides descendants of a collapsed node", () => {
    let tree = insertChild(createTree(), ROOT_ID, "A");
    tree = insertChild(tree, "A", "A1");
    tree = toggleCollapsed(tree, "A");
    expect(getVisibleFlatList(tree)).toEqual([{ id: "A", depth: 0 }]);
  });
});

describe("collectReachableTitles", () => {
  it("walks list fields breadth-first from the given roots", () => {
    const listFields: Record<string, string[]> = {
      Alpha: ["A1", "A2"],
      A1: ["A1a"],
      A2: [],
      A1a: [],
      Beta: [],
    };
    const result = collectReachableTitles(["Alpha", "Beta"], (title) => listFields[title] ?? []);
    expect(result).toEqual(["Alpha", "Beta", "A1", "A2", "A1a"]);
  });

  it("is resilient to a cycle", () => {
    const listFields: Record<string, string[]> = { A: ["B"], B: ["A"] };
    const result = collectReachableTitles(["A"], (title) => listFields[title] ?? []);
    expect(result).toEqual(["A", "B"]);
  });

  it("returns an empty list for no roots", () => {
    expect(collectReachableTitles([], () => [])).toEqual([]);
  });
});

describe("buildTreeFromTiddlers", () => {
  it("reconstructs structure from root and per-node list fields", () => {
    const tree = buildTreeFromTiddlers(
      ["Alpha", "Beta"],
      [{ title: "Alpha", list: "Child" }, { title: "Child" }, { title: "Beta" }],
    );
    expect(getChildren(tree, ROOT_ID)).toEqual(["Alpha", "Beta"]);
    expect(getChildren(tree, "Alpha")).toEqual(["Child"]);
    expect(tree.Child.parent).toBe("Alpha");
  });

  it("reads collapsed and done fields", () => {
    const tree = buildTreeFromTiddlers(
      ["Alpha"],
      [
        {
          title: "Alpha",
          [OUTLINE_COLLAPSED_FIELD]: OUTLINE_COLLAPSED_VALUE,
          [OUTLINE_DONE_FIELD]: OUTLINE_DONE_VALUE,
        },
      ],
    );
    expect(tree.Alpha.collapsed).toBe(true);
    expect(tree.Alpha.done).toBe(true);
  });

  it("adopts orphaned node tiddlers as top-level bullets instead of dropping them", () => {
    const tree = buildTreeFromTiddlers(["Alpha"], [{ title: "Alpha" }, { title: "Orphan" }]);
    expect(getChildren(tree, ROOT_ID)).toEqual(["Alpha", "Orphan"]);
  });

  it("ignores root-list entries that reference titles with no matching tiddler", () => {
    const tree = buildTreeFromTiddlers(["missing"], []);
    expect(getChildren(tree, ROOT_ID)).toEqual([]);
  });

  it("is resilient to a cycle in list fields (does not recurse infinitely)", () => {
    const tree = buildTreeFromTiddlers(
      ["A"],
      [
        { title: "A", list: "B" },
        { title: "B", list: "A" },
      ],
    );
    expect(getSubtreeIds(tree, "A")).toContain("B");
    expect(tree.B.children).toEqual([]);
  });
});

describe("treeToTiddlerPatches", () => {
  it("round-trips through buildTreeFromTiddlers and never emits text/type fields", () => {
    let tree = insertChild(createTree(), ROOT_ID, "Alpha");
    tree = insertChild(tree, "Alpha", "Child");
    tree = toggleDone(tree, "Child");

    const { rootList, nodes } = treeToTiddlerPatches(tree);
    expect(rootList).toEqual(["Alpha"]);
    for (const node of nodes) {
      expect(node.fields.text).toBeUndefined();
      expect(node.fields.type).toBeUndefined();
    }

    const rebuilt = buildTreeFromTiddlers(
      rootList,
      nodes.map((n) => ({ ...n.fields, title: n.title })),
    );
    expect(getChildren(rebuilt, ROOT_ID)).toEqual(["Alpha"]);
    expect(getChildren(rebuilt, "Alpha")).toEqual(["Child"]);
    expect(rebuilt.Child.done).toBe(true);
  });

  it("writes outline-parent as empty string for top-level nodes", () => {
    const tree = insertChild(createTree(), ROOT_ID, "Alpha");
    const { nodes } = treeToTiddlerPatches(tree);
    expect(nodes[0].fields[OUTLINE_PARENT_FIELD]).toBe("");
  });
});

describe("diffTrees", () => {
  it("reports changed structure, removed ids, and root reorders", () => {
    let prev = insertChild(createTree(), ROOT_ID, "A");
    prev = insertChild(prev, ROOT_ID, "B");

    let next = toggleDone(prev, "A");
    next = { ...removeSubtree(next, "B").tree };
    next = insertChild(next, ROOT_ID, "C");

    const diff = diffTrees(prev, next);
    expect(diff.changed.sort()).toEqual(["A", "C"]);
    expect(diff.removed).toEqual(["B"]);
    expect(diff.rootChanged).toBe(true);
  });

  it("reports a renamed node's old id as removed (its content moved, it isn't deleted)", () => {
    const prev = insertChild(createTree(), ROOT_ID, "Alpha");
    const next = renameNode(prev, "Alpha", "Launch checklist");
    const diff = diffTrees(prev, next);
    expect(diff.removed).toEqual(["Alpha"]);
    expect(diff.changed).toEqual(["Launch checklist"]);
    expect(diff.rootChanged).toBe(true);
  });

  it("reports no changes for an identical tree", () => {
    const tree = insertChild(createTree(), ROOT_ID, "A");
    const diff = diffTrees(tree, tree);
    expect(diff).toEqual({ changed: [], removed: [], rootChanged: false });
  });
});
