import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";

import type { GraphEdgeLite, GraphNetworkLite } from "./graph";

export type GraphModelNode = { id: string; kind: "note" | "tag"; degree: number };
export type GraphModel = { nodes: GraphModelNode[]; edges: GraphEdgeLite[] };
export type GraphShown = { links: boolean; tags: boolean };
export type Point = { x: number; y: number };

const isUserTag = (edge: GraphEdgeLite): boolean => edge.relation === "tag" && !edge.target.startsWith("$:/");

/** The nodes and edges to draw. The index lists notes only, so tags without a note get their node here. */
export const buildGraphModel = (network: GraphNetworkLite, shown: GraphShown): GraphModel => {
  const nodes = new Map<string, GraphModelNode>(
    network.nodes.map(({ id }) => [id, { id, kind: "note" as const, degree: 0 }]),
  );
  if (shown.tags) {
    for (const edge of network.edges.filter(isUserTag)) {
      nodes.set(edge.target, { id: edge.target, kind: "tag", degree: 0 });
    }
  }
  const edges = network.edges.filter((edge) => {
    if (edge.source === edge.target || !(edge.relation === "tag" ? shown.tags : shown.links)) return false;
    return nodes.has(edge.source) && nodes.has(edge.target);
  });
  for (const { source, target } of edges) {
    for (const id of [source, target]) (nodes.get(id) as GraphModelNode).degree += 1;
  }
  return { nodes: [...nodes.values()], edges };
};

const plural = (count: number, noun: string): string =>
  `${count.toLocaleString("en")} ${noun}${count === 1 ? "" : "s"}`;

export const describeCounts = (network: GraphNetworkLite): string => {
  if (network.nodes.length === 0) return "No notes yet";
  const { nodes, edges } = buildGraphModel(network, { links: true, tags: true });
  const links = edges.filter((edge) => edge.relation === "wikilink").length;
  const tags = nodes.filter((node) => node.kind === "tag").length;
  return [
    plural(network.nodes.length, "note"),
    links === 0 ? "no links yet" : plural(links, "link"),
    ...(tags === 0 ? [] : [plural(tags, "tag")]),
  ].join(", ");
};

/** What a node is joined to, in plain words. */
export const describeNode = (model: GraphModel, id: string): string => {
  const touching = model.edges.filter((edge) => edge.source === id || edge.target === id);
  const links = touching.filter((edge) => edge.relation === "wikilink").length;
  const tagged = touching.filter((edge) => edge.relation === "tag" && edge.target === id).length;
  if (tagged > 0) return `Tag on ${plural(tagged, "note")}`;
  return links === 0 ? "Not linked yet" : plural(links, "link");
};

export const nodeRadius = (degree: number): number => Math.min(18, 5 + 1.8 * Math.sqrt(degree));

/** Up to this many unlinked notes get cells wide enough for their labels; more pack into a tight field. */
const ROOMY_LIMIT = 24;

const placeInRows = (ids: string[], top: number, width: number, aspect: number): Array<[string, Point]> => {
  const [cellWidth, cellHeight] = ids.length <= ROOMY_LIMIT ? [132, 68] : [40, 40];
  const square = Math.ceil(Math.sqrt((ids.length * aspect * cellHeight) / cellWidth));
  const columns = Math.min(ids.length, Math.max(square, Math.floor(width / cellWidth)));
  return ids.map((id, index) => {
    const row = Math.floor(index / columns);
    const inRow = Math.min(columns, ids.length - row * columns);
    return [id, { x: ((index % columns) - (inRow - 1) / 2) * cellWidth, y: top + row * cellHeight }];
  });
};

/**
 * Settled positions, centred on x = 0. Runs to the end at once, so nothing drifts on screen.
 * `aspect` is the width / height of the space to fill. ECharts' own force layout compares every pair of
 * nodes on each step, which takes seconds at 3,000 notes, and it lets unlinked notes float away.
 */
export const layoutGraph = (model: GraphModel, aspect: number): Map<string, Point> => {
  const linked: Array<Point & { id: string; degree: number }> = model.nodes
    .filter((node) => node.degree > 0)
    // d3-force starts nodes without a position on a spiral, which makes the result repeatable.
    .map(({ id, degree }) => ({ id, degree, x: Number.NaN, y: Number.NaN }));
  const loose = model.nodes.filter((node) => node.degree === 0).map((node) => node.id);

  const ticks = linked.length > 500 ? 60 : 300;
  forceSimulation(linked)
    .alphaDecay(1 - 0.001 ** (1 / ticks))
    .force(
      "link",
      forceLink<(typeof linked)[number], { source: string; target: string }>(
        model.edges.map(({ source, target }) => ({ source, target })),
      )
        .id((node) => node.id)
        .distance(70),
    )
    .force("charge", forceManyBody().strength(-260).theta(1.4).distanceMax(500))
    .force("x", forceX(0).strength(0.06 / aspect))
    .force("y", forceY(0).strength(0.06 * aspect))
    .stop()
    .tick(ticks)
    // Only the last steps push overlapping nodes apart: it is the slowest force, and the shape is set by now.
    .force(
      "collide",
      forceCollide<(typeof linked)[number]>((node) => nodeRadius(node.degree) + 10),
    )
    .tick(8);

  const xs = linked.map((node) => node.x);
  const [left, right] = linked.length > 0 ? [Math.min(...xs), Math.max(...xs)] : [0, 0];
  const bottom = linked.length > 0 ? Math.max(...linked.map((node) => node.y)) + 96 : 0;
  return new Map([
    ...linked.map(({ id, x, y }): [string, Point] => [id, { x: x - (left + right) / 2, y }]),
    ...placeInRows(loose, bottom, right - left, aspect),
  ]);
};

/** The zoom that shows every point in a space of this many pixels. */
export const fitZoom = (points: Point[], width: number, height: number): number => {
  const span = (values: number[]): number => Math.max(1, Math.max(...values) - Math.min(...values));
  if (points.length === 0) return 1;
  const across = width / span(points.map((point) => point.x));
  const down = height / span(points.map((point) => point.y));
  return Math.max(0.02, Math.min(1.5, across, down));
};

/** A node on screen, in pixels. `width` is the width of its label. */
export type LabelSpot = Point & { id: string; radius: number; degree: number; width: number };

export const LABEL_GAP = 5;
const LABEL_HEIGHT = 16;
/** One in this many notes, up to eight, keeps its label in a crowd, even across a smaller node. */
const LANDMARK_SHARE = 25;

/** The labels that fit below their nodes without touching each other or a node, most linked first. */
export const pickLabels = (spots: LabelSpot[], selected: string): Set<string> => {
  const taken: Array<{ x: number; y: number; width: number }> = [];
  const chosen = new Set<string>();
  const byImportance = [...spots].sort(
    (a, b) => Number(b.id === selected) - Number(a.id === selected) || b.degree - a.degree || a.id.localeCompare(b.id),
  );
  const landmarks = new Set(byImportance.slice(0, Math.min(8, Math.floor(spots.length / LANDMARK_SHARE))));
  for (const spot of byImportance) {
    const y = spot.y + spot.radius + LABEL_GAP;
    const hitsLabel = taken.some(
      (other) =>
        Math.abs(other.x - spot.x) < (other.width + spot.width) / 2 + 6 && Math.abs(other.y - y) < LABEL_HEIGHT,
    );
    const hitsNode = spots.some(
      (other) =>
        other !== spot &&
        !(landmarks.has(spot) && !landmarks.has(other)) &&
        Math.abs(other.x - spot.x) < spot.width / 2 + other.radius + 3 &&
        other.y + other.radius > y &&
        other.y - other.radius < y + LABEL_HEIGHT,
    );
    if (spot.id !== selected && (hitsLabel || hitsNode)) continue;
    taken.push({ x: spot.x, y, width: spot.width });
    chosen.add(spot.id);
  }
  return chosen;
};
