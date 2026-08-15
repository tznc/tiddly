import { describe, expect, it } from "vitest";

import {
  BULLET_COLLAPSED_FIELD,
  BULLET_COLLAPSED_VALUE,
  BULLET_DONE_FIELD,
  BULLET_DONE_VALUE,
  BULLET_PARENT_FIELD,
  ROOT_ID,
  buildTreeFromTiddlers,
  createTree,
  diffTrees,
  getAncestorPath,
  getChildren,
  getSubtreeIds,
  getVisibleFlatList,
  indentNode,
  insertChild,
  insertSiblingAfter,
  makeBulletId,
  mergeIntoPrevious,
  moveNodeDown,
  moveNodeUp,
  outdentNode,
  removeSubtree,
  setNodeText,
  toggleCollapsed,
  toggleDone,
  treeToTiddlerPatches,
} from "./bullets-core";

describe("makeBulletId", () => {
  it("returns unique ids under the bullet title prefix", () => {
    const a = makeBulletId();
    const b = makeBulletId();
    expect(a).toMatch(/^\$:\/bullets\//);
    expect(a).not.toBe(b);
  });
});

describe("insertChild / insertSiblingAfter", () => {
  it("inserts a first child under the root", () => {
    const tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    expect(getChildren(tree, ROOT_ID)).toEqual(["a"]);
    expect(tree.a).toMatchObject({ id: "a", text: "Alpha", parent: ROOT_ID, children: [] });
  });

  it("inserts a sibling right after the given node", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, ROOT_ID, "c", "Gamma");
    tree = insertSiblingAfter(tree, "a", "b", "Beta");
    expect(getChildren(tree, ROOT_ID)).toEqual(["a", "b", "c"]);
    expect(tree.b.parent).toBe(ROOT_ID);
  });

  it("inserts nested children under a non-root parent", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, "a", "a1", "Child one");
    tree = insertChild(tree, "a", "a2", "Child two");
    expect(getChildren(tree, "a")).toEqual(["a1", "a2"]);
    expect(tree.a1.parent).toBe("a");
  });

  it("throws when inserting a sibling after an unknown node", () => {
    expect(() => insertSiblingAfter(createTree(), "missing", "x")).toThrow();
  });
});

describe("indentNode", () => {
  it("nests a node under its preceding sibling", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, ROOT_ID, "b", "Beta");
    tree = indentNode(tree, "b");
    expect(getChildren(tree, ROOT_ID)).toEqual(["a"]);
    expect(getChildren(tree, "a")).toEqual(["b"]);
    expect(tree.b.parent).toBe("a");
  });

  it("is a no-op for the first child (no preceding sibling)", () => {
    const base = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    const tree = indentNode(base, "a");
    expect(tree).toBe(base);
  });

  it("expands a collapsed target parent so the indented node stays visible", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, ROOT_ID, "b", "Beta");
    tree = { ...tree, a: { ...tree.a, collapsed: true } };
    tree = indentNode(tree, "b");
    expect(tree.a.collapsed).toBe(false);
  });

  it("appends as the last child when the preceding sibling already has children", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, "a", "a1", "Child");
    tree = insertChild(tree, ROOT_ID, "b", "Beta");
    tree = indentNode(tree, "b");
    expect(getChildren(tree, "a")).toEqual(["a1", "b"]);
  });
});

describe("outdentNode", () => {
  it("moves a node to be the next sibling of its former parent", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, "a", "a1", "Child one");
    tree = insertChild(tree, "a", "a2", "Child two");
    tree = insertChild(tree, ROOT_ID, "b", "Beta");
    tree = outdentNode(tree, "a1");
    expect(getChildren(tree, ROOT_ID)).toEqual(["a", "a1", "b"]);
    expect(getChildren(tree, "a")).toEqual(["a2"]);
    expect(tree.a1.parent).toBe(ROOT_ID);
  });

  it("is a no-op for a node already at the top level", () => {
    const base = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    const tree = outdentNode(base, "a");
    expect(tree).toBe(base);
  });

  it("supports outdenting from a depth of three or more", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, "a", "b", "B");
    tree = insertChild(tree, "b", "c", "C");
    tree = outdentNode(tree, "c");
    expect(tree.c.parent).toBe("a");
    expect(getChildren(tree, "a")).toEqual(["b", "c"]);
  });
});

describe("moveNodeUp / moveNodeDown", () => {
  function threeSiblings() {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, ROOT_ID, "b", "B");
    tree = insertChild(tree, ROOT_ID, "c", "C");
    return tree;
  }

  it("swaps a node with its previous sibling", () => {
    const tree = moveNodeUp(threeSiblings(), "b");
    expect(getChildren(tree, ROOT_ID)).toEqual(["b", "a", "c"]);
  });

  it("swaps a node with its next sibling", () => {
    const tree = moveNodeDown(threeSiblings(), "b");
    expect(getChildren(tree, ROOT_ID)).toEqual(["a", "c", "b"]);
  });

  it("moveNodeUp is a no-op for the first sibling", () => {
    const base = threeSiblings();
    expect(moveNodeUp(base, "a")).toBe(base);
  });

  it("moveNodeDown is a no-op for the last sibling", () => {
    const base = threeSiblings();
    expect(moveNodeDown(base, "c")).toBe(base);
  });
});

describe("text / collapsed / done toggles", () => {
  it("setNodeText replaces the text field only", () => {
    const base = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    const tree = setNodeText(base, "a", "Renamed");
    expect(tree.a.text).toBe("Renamed");
    expect(tree.a.children).toEqual(base.a.children);
  });

  it("toggleCollapsed flips collapsed state", () => {
    const base = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    const collapsed = toggleCollapsed(base, "a");
    expect(collapsed.a.collapsed).toBe(true);
    expect(toggleCollapsed(collapsed, "a").a.collapsed).toBe(false);
  });

  it("toggleDone flips done state", () => {
    const base = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    const done = toggleDone(base, "a");
    expect(done.a.done).toBe(true);
    expect(toggleDone(done, "a").a.done).toBe(false);
  });
});

describe("getSubtreeIds / removeSubtree", () => {
  function nestedTree() {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, "a", "b", "B");
    tree = insertChild(tree, "b", "c", "C");
    tree = insertChild(tree, ROOT_ID, "d", "D");
    return tree;
  }

  it("collects a node and all descendants depth-first", () => {
    expect(getSubtreeIds(nestedTree(), "a")).toEqual(["a", "b", "c"]);
  });

  it("removes a node and its whole subtree, detaching it from its parent", () => {
    const tree = removeSubtree(nestedTree(), "a");
    expect(tree.a).toBeUndefined();
    expect(tree.b).toBeUndefined();
    expect(tree.c).toBeUndefined();
    expect(getChildren(tree, ROOT_ID)).toEqual(["d"]);
  });

  it("is a no-op when the node does not exist", () => {
    const base = nestedTree();
    expect(removeSubtree(base, "missing")).toBe(base);
  });
});

describe("mergeIntoPrevious", () => {
  it("appends a childless node's text onto the previous node, then deletes it", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Hello ");
    tree = insertSiblingAfter(tree, "a", "b", "World");
    tree = mergeIntoPrevious(tree, "b", "a");
    expect(tree.a.text).toBe("Hello World");
    expect(tree.b).toBeUndefined();
    expect(getChildren(tree, ROOT_ID)).toEqual(["a"]);
  });

  it("does nothing when the node being merged has children", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertSiblingAfter(tree, "a", "b", "B");
    tree = insertChild(tree, "b", "b1", "Child");
    const result = mergeIntoPrevious(tree, "b", "a");
    expect(result).toBe(tree);
    expect(result.b).toBeDefined();
  });
});

describe("getVisibleFlatList", () => {
  it("flattens the tree in document order with depth", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, "a", "a1", "A1");
    tree = insertChild(tree, ROOT_ID, "b", "B");
    expect(getVisibleFlatList(tree)).toEqual([
      { id: "a", depth: 0 },
      { id: "a1", depth: 1 },
      { id: "b", depth: 0 },
    ]);
  });

  it("hides descendants of a collapsed node", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, "a", "a1", "A1");
    tree = toggleCollapsed(tree, "a");
    expect(getVisibleFlatList(tree)).toEqual([{ id: "a", depth: 0 }]);
  });

  it("supports flattening from a zoomed-in scope", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, "a", "a1", "A1");
    tree = insertChild(tree, "a1", "a1a", "A1a");
    expect(getVisibleFlatList(tree, "a")).toEqual([
      { id: "a1", depth: 0 },
      { id: "a1a", depth: 1 },
    ]);
  });
});

describe("getAncestorPath", () => {
  it("returns ancestors root-most first, excluding the node itself", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "A");
    tree = insertChild(tree, "a", "b", "B");
    tree = insertChild(tree, "b", "c", "C");
    expect(getAncestorPath(tree, "c")).toEqual(["a", "b"]);
  });

  it("returns an empty path for a top-level node", () => {
    const tree = insertChild(createTree(), ROOT_ID, "a", "A");
    expect(getAncestorPath(tree, "a")).toEqual([]);
  });
});

describe("buildTreeFromTiddlers", () => {
  it("reconstructs structure from root and per-node list fields", () => {
    const tree = buildTreeFromTiddlers(["a", "b"], [
      { title: "a", text: "Alpha", list: "a1" },
      { title: "a1", text: "Child" },
      { title: "b", text: "Beta" },
    ]);
    expect(getChildren(tree, ROOT_ID)).toEqual(["a", "b"]);
    expect(getChildren(tree, "a")).toEqual(["a1"]);
    expect(tree.a1.parent).toBe("a");
  });

  it("reads collapsed and done fields", () => {
    const tree = buildTreeFromTiddlers(["a"], [
      {
        title: "a",
        text: "Alpha",
        [BULLET_COLLAPSED_FIELD]: BULLET_COLLAPSED_VALUE,
        [BULLET_DONE_FIELD]: BULLET_DONE_VALUE,
      },
    ]);
    expect(tree.a.collapsed).toBe(true);
    expect(tree.a.done).toBe(true);
  });

  it("adopts orphaned node tiddlers as top-level bullets instead of dropping them", () => {
    const tree = buildTreeFromTiddlers(["a"], [
      { title: "a", text: "Alpha" },
      { title: "orphan", text: "Not reachable from root" },
    ]);
    expect(getChildren(tree, ROOT_ID)).toEqual(["a", "orphan"]);
  });

  it("ignores root-list entries that reference titles with no matching tiddler", () => {
    const tree = buildTreeFromTiddlers(["missing"], []);
    expect(getChildren(tree, ROOT_ID)).toEqual([]);
  });

  it("is resilient to a cycle in list fields (does not recurse infinitely)", () => {
    const tree = buildTreeFromTiddlers(["a"], [
      { title: "a", text: "A", list: "b" },
      { title: "b", text: "B", list: "a" },
    ]);
    expect(getSubtreeIds(tree, "a")).toContain("b");
    expect(tree.b.children).toEqual([]);
  });
});

describe("treeToTiddlerPatches", () => {
  it("round-trips through buildTreeFromTiddlers", () => {
    let tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    tree = insertChild(tree, "a", "a1", "Child");
    tree = toggleDone(tree, "a1");

    const { rootList, nodes } = treeToTiddlerPatches(tree);
    expect(rootList).toEqual(["a"]);

    const rebuilt = buildTreeFromTiddlers(rootList, nodes.map((n) => ({ ...n.fields, title: n.title })));
    expect(getChildren(rebuilt, ROOT_ID)).toEqual(["a"]);
    expect(getChildren(rebuilt, "a")).toEqual(["a1"]);
    expect(rebuilt.a1.done).toBe(true);
  });

  it("writes bullet-parent as empty string for top-level nodes", () => {
    const tree = insertChild(createTree(), ROOT_ID, "a", "Alpha");
    const { nodes } = treeToTiddlerPatches(tree);
    expect(nodes[0].fields[BULLET_PARENT_FIELD]).toBe("");
  });
});

describe("diffTrees", () => {
  it("reports changed text, new nodes, removed nodes, and root reorders", () => {
    let prev = insertChild(createTree(), ROOT_ID, "a", "A");
    prev = insertChild(prev, ROOT_ID, "b", "B");

    let next = setNodeText(prev, "a", "A renamed");
    next = removeSubtree(next, "b");
    next = insertChild(next, ROOT_ID, "c", "C");

    const diff = diffTrees(prev, next);
    expect(diff.changed.sort()).toEqual(["a", "c"]);
    expect(diff.removed).toEqual(["b"]);
    expect(diff.rootChanged).toBe(true);
  });

  it("reports no changes for an identical tree", () => {
    const tree = insertChild(createTree(), ROOT_ID, "a", "A");
    const diff = diffTrees(tree, tree);
    expect(diff).toEqual({ changed: [], removed: [], rootChanged: false });
  });
});
