import { describe, expect, it } from "vitest";

import {
  buildNodeMap,
  childrenOf,
  columnsForSelection,
  computeAddChild,
  computeAddSiblingAfter,
  computeIndent,
  computeMoveDown,
  computeMoveUp,
  computeOutdent,
  descendantsOf,
  nextCardTitle,
  nextSelectionAfterDelete,
  orderBetween,
  pathToRoot,
  siblingsOf,
  type TreeNodeMap,
} from "./tree-core";

const ROOT = "My Tree";

function tree(entries: Record<string, { parent: string; order: number }>): TreeNodeMap {
  const nodes: TreeNodeMap = {};
  for (const [title, { parent, order }] of Object.entries(entries)) {
    nodes[title] = { parent, root: ROOT, order };
  }
  return nodes;
}

describe("tree-core", () => {
  it("buildNodeMap keeps only tiddlers with the full tree-* field set", () => {
    const nodes = buildNodeMap([
      { title: "A", fields: { "tree-parent": ROOT, "tree-root": ROOT, "tree-order": 1000 } },
      { title: "Not a card", fields: { text: "hello" } },
      { title: "Missing root", fields: { "tree-parent": ROOT, "tree-order": 1000 } },
    ]);
    expect(Object.keys(nodes)).toEqual(["A"]);
    expect(nodes.A).toEqual({ parent: ROOT, root: ROOT, order: 1000 });
  });

  it("childrenOf sorts by order then title", () => {
    const nodes = tree({
      B: { parent: ROOT, order: 2000 },
      A: { parent: ROOT, order: 1000 },
      C: { parent: ROOT, order: 2000 },
    });
    expect(childrenOf(nodes, ROOT)).toEqual(["A", "B", "C"]);
  });

  it("siblingsOf includes the node itself", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
      Child: { parent: "A", order: 1000 },
    });
    expect(siblingsOf(nodes, "A")).toEqual(["A", "B"]);
    expect(siblingsOf(nodes, "Child")).toEqual(["Child"]);
    expect(siblingsOf(nodes, "missing")).toEqual([]);
  });

  it("orderBetween handles both, one, or no bounds", () => {
    expect(orderBetween(null, null)).toBe(1000);
    expect(orderBetween(null, 1000)).toBe(0);
    expect(orderBetween(1000, null)).toBe(2000);
    expect(orderBetween(1000, 2000)).toBe(1500);
  });

  it("computeAddChild appends after existing children", () => {
    const nodes = tree({ A: { parent: ROOT, order: 1000 } });
    expect(computeAddChild(nodes, ROOT)).toEqual({ parent: ROOT, order: 2000 });
    expect(computeAddChild(nodes, "A")).toEqual({ parent: "A", order: 1000 });
  });

  it("computeAddSiblingAfter slots between the node and its next sibling", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
    });
    expect(computeAddSiblingAfter(nodes, "A")).toEqual({ parent: ROOT, order: 1500 });
    expect(computeAddSiblingAfter(nodes, "B")).toEqual({ parent: ROOT, order: 3000 });
    expect(computeAddSiblingAfter(nodes, "missing")).toBeNull();
  });

  it("computeIndent makes a card the last child of its previous sibling", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
      AChild: { parent: "A", order: 1000 },
    });
    expect(computeIndent(nodes, "B")).toEqual({ parent: "A", order: 2000 });
    expect(computeIndent(nodes, "A")).toBeNull();
  });

  it("computeOutdent moves a card to just after its parent, as a sibling", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
      AChild: { parent: "A", order: 1000 },
    });
    expect(computeOutdent(nodes, "AChild")).toEqual({ parent: ROOT, order: 1500 });
    expect(computeOutdent(nodes, "A")).toBeNull();
  });

  it("computeMoveUp / computeMoveDown swap adjacent siblings", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
      C: { parent: ROOT, order: 3000 },
    });
    expect(computeMoveUp(nodes, "A")).toBeNull();
    expect(computeMoveUp(nodes, "C")).toEqual({ parent: ROOT, order: 1500 });
    expect(computeMoveDown(nodes, "C")).toBeNull();
    expect(computeMoveDown(nodes, "A")).toEqual({ parent: ROOT, order: 2500 });
  });

  it("descendantsOf collects the whole subtree", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      A1: { parent: "A", order: 1000 },
      A2: { parent: "A", order: 2000 },
      A1a: { parent: "A1", order: 1000 },
      B: { parent: ROOT, order: 2000 },
    });
    expect(descendantsOf(nodes, "A").sort()).toEqual(["A1", "A1a", "A2"].sort());
    expect(descendantsOf(nodes, "B")).toEqual([]);
  });

  it("descendantsOf terminates on a tree-parent cycle, listing each card once", () => {
    // Hand-edited fields can make cards each other's parents; neither reaches the root.
    const nodes = tree({
      X: { parent: "Y", order: 1000 },
      Y: { parent: "X", order: 1000 },
      Self: { parent: "Self", order: 1000 },
    });
    expect(descendantsOf(nodes, "X")).toEqual(["Y"]);
    expect(descendantsOf(nodes, "Self")).toEqual([]);
  });

  it("nextSelectionAfterDelete prefers previous sibling, then next, then null", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
      C: { parent: ROOT, order: 3000 },
      Solo: { parent: "B", order: 1000 },
    });
    expect(nextSelectionAfterDelete(nodes, "B")).toBe("A");
    expect(nextSelectionAfterDelete(nodes, "A")).toBe("B");
    expect(nextSelectionAfterDelete(nodes, "Solo")).toBeNull();
  });

  it("pathToRoot returns the ancestor chain excluding root and self", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      A1: { parent: "A", order: 1000 },
      A1a: { parent: "A1", order: 1000 },
    });
    expect(pathToRoot(nodes, ROOT, "A1a")).toEqual(["A", "A1"]);
    expect(pathToRoot(nodes, ROOT, "A")).toEqual([]);
  });

  it("pathToRoot terminates on a tree-parent cycle", () => {
    const nodes = tree({
      X: { parent: "Y", order: 1000 },
      Y: { parent: "Z", order: 1000 },
      Z: { parent: "Y", order: 1000 },
      Self: { parent: "Self", order: 1000 },
    });
    expect(pathToRoot(nodes, ROOT, "X")).toEqual(["Z", "Y"]);
    expect(pathToRoot(nodes, ROOT, "Self")).toEqual([]);
  });

  it("columnsForSelection fans out along the selected path and stops at leaves", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 2000 },
      A1: { parent: "A", order: 1000 },
      A2: { parent: "A", order: 2000 },
    });
    expect(columnsForSelection(nodes, ROOT, [])).toEqual([["A", "B"]]);
    expect(columnsForSelection(nodes, ROOT, ["A"])).toEqual([
      ["A", "B"],
      ["A1", "A2"],
    ]);
    expect(columnsForSelection(nodes, ROOT, ["B"])).toEqual([["A", "B"]]);
    expect(columnsForSelection(nodes, ROOT, ["A", "A1"])).toEqual([
      ["A", "B"],
      ["A1", "A2"],
    ]);
  });

  it("nextCardTitle skips already-used titles", () => {
    const existing = new Set([`${ROOT}/Card 1`, `${ROOT}/Card 2`]);
    expect(nextCardTitle(ROOT, existing)).toBe(`${ROOT}/Card 3`);
    expect(nextCardTitle(ROOT, new Set())).toBe(`${ROOT}/Card 1`);
  });
});
