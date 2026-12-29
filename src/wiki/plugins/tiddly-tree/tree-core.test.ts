import { describe, expect, it } from "vitest";

import {
  buildNodeMap,
  childrenOf,
  columnsByDepth,
  computeAddChild,
  computeAddSiblingAfter,
  computeIndent,
  computeMoveDown,
  computeMoveUp,
  computeOutdent,
  descendantsOf,
  groupedColumns,
  nextCardTitle,
  nextSelectionAfterDelete,
  orderBetween,
  pathToRoot,
  rehomeLost,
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

  const branching = tree({
    B: { parent: ROOT, order: 2000 },
    A: { parent: ROOT, order: 1000 },
    C: { parent: ROOT, order: 3000 },
    C1: { parent: "C", order: 1 },
    A2: { parent: "A", order: 2000 },
    A1: { parent: "A", order: 1000 },
    C1a: { parent: "C1", order: 1 },
  });

  it("columnsByDepth lists every card at each depth, in reading order", () => {
    expect(columnsByDepth(branching, ROOT, 7)).toEqual([["A", "B", "C"], ["A1", "A2", "C1"], ["C1a"]]);
    expect(columnsByDepth({}, ROOT, 0)).toEqual([]);
  });

  it("columnsByDepth ends on a tree-parent cycle through the root", () => {
    const nodes = tree({ A: { parent: ROOT, order: 1 }, [ROOT]: { parent: "A", order: 1 } });
    expect(columnsByDepth(nodes, ROOT, 2)).toEqual([["A"], [ROOT]]);
  });

  it("groupedColumns keeps every parent's group, whatever is selected", () => {
    const columns = [
      [{ parent: ROOT, cards: ["A", "B", "C"] }],
      [
        { parent: "A", cards: ["A1", "A2"] },
        { parent: "C", cards: ["C1"] },
      ],
      [{ parent: "C1", cards: ["C1a"] }],
    ];
    expect(groupedColumns(branching, ROOT, "")).toEqual(columns);
    expect(groupedColumns(branching, ROOT, "A")).toEqual(columns);
  });

  it("groupedColumns adds an empty group for a selected card without children", () => {
    expect(groupedColumns(branching, ROOT, "B")[1].map((group) => group.parent)).toEqual(["A", "B", "C"]);
    expect(groupedColumns(branching, ROOT, "C1a")[3]).toEqual([{ parent: "C1a", cards: [] }]);
    expect(groupedColumns({}, ROOT, "")).toEqual([]);
  });

  it("nextCardTitle skips already-used titles", () => {
    const existing = new Set([`${ROOT}/Card 1`, `${ROOT}/Card 2`]);
    expect(nextCardTitle(ROOT, existing)).toBe(`${ROOT}/Card 3`);
    expect(nextCardTitle(ROOT, new Set())).toBe(`${ROOT}/Card 1`);
  });

  it("numbers a sibling group again only when no number lies between the neighbours", () => {
    const nodes = tree({
      A: { parent: ROOT, order: 1000 },
      B: { parent: ROOT, order: 1000 + 2 ** -43 },
      C: { parent: ROOT, order: 3000 },
    });
    expect(computeMoveUp(nodes, "C")).toEqual({
      parent: ROOT,
      order: 2000,
      renumber: [
        { title: "A", order: 1000 },
        { title: "B", order: 3000 },
      ],
    });
    expect(computeAddSiblingAfter(nodes, "B")).not.toHaveProperty("renumber");
  });
});

describe("rehomeLost", () => {
  const parents = (entries: Record<string, string>) => {
    const nodes = tree(
      Object.fromEntries(Object.entries(entries).map(([title, parent]) => [title, { parent, order: 1 }])),
    );
    rehomeLost(nodes, ROOT);
    return Object.fromEntries(Object.entries(nodes).map(([title, node]) => [title, node.parent]));
  };

  it("puts one card of a circle in the first column, and keeps the others and their branches under it", () => {
    const circle = { B: "A", C: "B", A: "C", Side: "C", Fine: ROOT, Self: "Self" };
    const mended = { A: ROOT, B: "A", C: "B", Side: "C", Fine: ROOT, Self: ROOT };
    expect(parents(circle)).toEqual(mended);
    expect(parents(Object.fromEntries(Object.entries(circle).reverse()))).toEqual(mended);
  });

  it("puts a card whose parent is gone in the first column, and leaves a sound tree alone", () => {
    expect(parents({ A: "Gone", B: "A", C: ROOT })).toEqual({ A: ROOT, B: "A", C: ROOT });
  });

  it("never makes the tree a card of itself", () => {
    expect(parents({ [ROOT]: ROOT, A: ROOT, B: "A" })).toEqual({ A: ROOT, B: "A" });
  });
});
