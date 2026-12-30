import { describe, expect, it } from "vitest";

import type { GraphEdgeLite, GraphNetworkLite } from "./graph";
import {
  buildGraphModel,
  describeCounts,
  describeNode,
  fitZoom,
  layoutGraph,
  nodeRadius,
  pickLabels,
} from "./graph-layout";

const network = (
  titles: string[],
  edges: Array<[string, string, GraphEdgeLite["relation"]?]> = [],
): GraphNetworkLite => ({
  nodes: titles.map((title) => ({ id: title, title, degree: 0, nodeType: "note" })),
  edges: edges.map(([source, target, relation = "wikilink"]) => ({ source, target, relation })),
  stats: { nodeCount: titles.length, edgeCount: edges.length },
});

const numbered = (count: number): string[] => Array.from({ length: count }, (_, index) => `Note ${index}`);
const everything = { links: true, tags: true };

describe("buildGraphModel", () => {
  it("adds a node for a tag that has no note of its own", () => {
    const model = buildGraphModel(network(["Trip"], [["Trip", "travel", "tag"]]), everything);
    expect(model.nodes).toEqual([
      { id: "Trip", kind: "note", degree: 1 },
      { id: "travel", kind: "tag", degree: 1 },
    ]);
    expect(model.edges).toHaveLength(1);
  });

  it("shows a note used as a tag as a tag, and as a note again when tags are off", () => {
    const tagged = network(["Trip", "travel"], [["Trip", "travel", "tag"]]);
    expect(buildGraphModel(tagged, everything).nodes[1].kind).toBe("tag");
    expect(buildGraphModel(tagged, { links: true, tags: false }).nodes).toEqual([
      { id: "Trip", kind: "note", degree: 0 },
      { id: "travel", kind: "note", degree: 0 },
    ]);
  });

  it("leaves out system tags, links to missing notes and links from a note to itself", () => {
    const model = buildGraphModel(
      network(
        ["A"],
        [
          ["A", "$:/tags/Macro", "tag"],
          ["A", "Missing"],
          ["A", "A"],
        ],
      ),
      everything,
    );
    expect(model).toEqual({ nodes: [{ id: "A", kind: "note", degree: 0 }], edges: [] });
  });

  it("keeps every note when links are off", () => {
    const model = buildGraphModel(network(["A", "B"], [["A", "B"]]), { links: false, tags: true });
    expect(model.nodes.map((node) => node.id)).toEqual(["A", "B"]);
    expect(model.edges).toEqual([]);
  });
});

describe("cards of a tree", () => {
  const tree = network(
    ["Trip", "Trip/Card 1", "Trip/Card 2", "Ferry"],
    [
      ["Trip/Card 1", "Trip", "card"],
      ["Trip/Card 2", "Trip/Card 1", "card"],
      ["Trip/Card 2", "Ferry"],
    ],
  );

  it("are joined to their parent while links are shown", () => {
    expect(buildGraphModel(tree, everything).nodes.map((node) => node.degree)).toEqual([1, 2, 2, 1]);
    expect(buildGraphModel(tree, { links: false, tags: true }).edges).toEqual([]);
  });

  it("are named apart from links", () => {
    expect(describeCounts(tree)).toBe("4 notes, 1 link");
    expect(["Trip", "Trip/Card 1", "Trip/Card 2", "Ferry"].map((id) => describeNode(tree, id))).toEqual([
      "1 child card",
      "Card in a tree, 1 child card",
      "1 link, card in a tree",
      "1 link",
    ]);
  });
});

describe("describeCounts", () => {
  it.each([
    [network([]), "No notes yet"],
    [network(["A"]), "1 note, no links yet"],
    [network(["A", "B"]), "2 notes, no links yet"],
    [network(["A", "B"], [["A", "B"]]), "2 notes, 1 link"],
    [network(["A"], [["A", "x", "tag"]]), "1 note, no links yet, 1 tag"],
    [
      network(numbered(3000), [
        ["Note 1", "Note 2"],
        ["Note 2", "Note 3"],
      ]),
      "3,000 notes, 2 links",
    ],
  ])("describes the network in plain words: %#", (input, expected) => {
    expect(describeCounts(input)).toBe(expected);
  });
});

describe("describeNode", () => {
  const input = network(
    ["A", "B", "C", "D", "E"],
    [
      ["A", "B"],
      ["A", "A"],
      ["A", "Gone"],
      ["A", "travel", "tag"],
      ["C", "travel", "tag"],
      ["C", "$:/tags/Macro", "tag"],
      ["E", "Gone"],
    ],
  );

  it.each([
    ["A", "1 link, 1 to a missing note, 1 tag"],
    ["B", "1 link"],
    ["C", "No links yet, 1 tag"],
    ["D", "Not linked yet"],
    ["E", "1 link to a missing note"],
    ["travel", "Tag on 2 notes"],
    ["Gone", "Missing note, linked from 2 notes"],
  ])("says what %s is joined to", (id, expected) => {
    expect(describeNode(input, id)).toBe(expected);
  });
});

describe("layoutGraph", () => {
  const distances = (points: Array<{ x: number; y: number }>): number[] =>
    points.flatMap((a, i) => points.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y)));

  it("puts the same graph in the same place every time", () => {
    const model = buildGraphModel(network(["A", "B", "C"], [["A", "B"]]), everything);
    expect(layoutGraph(model, 1.5)).toEqual(layoutGraph(model, 1.5));
  });

  it("sets two unlinked notes side by side, far enough apart for their labels", () => {
    const at = layoutGraph(buildGraphModel(network(["A", "B"]), everything), 1.5);
    expect(at.get("A")?.y).toBe(at.get("B")?.y);
    expect((at.get("B")?.x ?? 0) - (at.get("A")?.x ?? 0)).toBeGreaterThanOrEqual(120);
  });

  it("lines unlinked notes up in rows below the linked ones", () => {
    const linked: Array<[string, string]> = numbered(10)
      .slice(1)
      .map((title) => [title, "Note 0"]);
    const at = layoutGraph(buildGraphModel(network(numbered(30), linked), everything), 1.5);
    const ys = numbered(30).map((title) => at.get(title)?.y ?? Number.NaN);
    expect(Math.min(...ys.slice(10))).toBeGreaterThan(Math.max(...ys.slice(0, 10)));
    expect(new Set(ys.slice(10)).size).toBeLessThan(10);
  });

  it("keeps linked notes off each other", () => {
    const star: Array<[string, string]> = numbered(40)
      .slice(1)
      .map((title) => [title, "Note 0"]);
    const at = layoutGraph(buildGraphModel(network(numbered(40), star), everything), 1.5);
    expect(Math.min(...distances([...at.values()]))).toBeGreaterThan(2 * nodeRadius(1));
  });
});

describe("fitZoom", () => {
  it("shrinks a large graph to the space and does not blow up a small one", () => {
    const wide = [
      { x: 0, y: 0 },
      { x: 2000, y: 100 },
    ];
    expect(fitZoom(wide, 1000, 500)).toBeCloseTo(0.5);
    expect(fitZoom([{ x: 0, y: 0 }], 1000, 500)).toBeLessThanOrEqual(1.5);
  });

  it("stays positive when there is no room", () => {
    expect(fitZoom([{ x: 0, y: 0 }], -10, -10)).toBeGreaterThan(0);
  });
});

describe("pickLabels", () => {
  const spot = (id: string, x: number, y: number, degree = 0) => ({ id, x, y, radius: 6, degree, width: 60 });

  it("labels the most linked note when two labels would collide", () => {
    expect([...pickLabels([spot("quiet", 0, 0, 1), spot("hub", 30, 0, 9)], "")]).toEqual(["hub"]);
  });

  it("always labels the selected note first", () => {
    expect([...pickLabels([spot("quiet", 0, 0, 1), spot("hub", 30, 0, 9)], "quiet")]).toEqual(["quiet"]);
  });

  it("hides a label that would sit on another node", () => {
    expect([...pickLabels([spot("above", 0, 0, 2), spot("below", 0, 16, 0)], "")]).toEqual(["below"]);
  });

  it("names the most linked notes of a crowd even across a smaller node", () => {
    const crowd = numbered(40).map((title, index) => spot(title, 300 + 100 * index, 0));
    expect(pickLabels([...crowd, spot("hub", 0, 0, 9), spot("leaf", 0, 16, 1)], "")).toContain("hub");
  });

  it("names the neighbours of the node in use before other notes, also across a node", () => {
    const spots = [spot("picked", 0, 0), spot("friend", 200, 0), spot("hub", 230, 0, 9), spot("under", 200, 16)];
    const labels = pickLabels(spots, "picked", new Set(["friend"]));
    expect(labels).toContain("friend");
    expect(labels).not.toContain("hub");
  });

  it("labels everything when there is room", () => {
    expect(pickLabels([spot("a", 0, 0), spot("b", 200, 0), spot("c", 0, 200)], "").size).toBe(3);
  });
});
