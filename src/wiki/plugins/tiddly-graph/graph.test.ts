import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GraphInspector,
  deriveGraphAnalysis,
  loadGraphNetwork,
  loadGraphNodeDetail,
  requireGraphBridge,
  resetGraphStoreForTests,
  selectGraphNode,
  type GraphDetailLite,
  type GraphNetworkLite,
} from "./graph";
import { GraphPage } from "./graph-page";

vi.mock("./graph-chart", () => ({ GraphChart: () => null }));

type BridgeHost = Omit<Window, "__TW_TAURI_BRIDGE__"> & { __TW_TAURI_BRIDGE__?: Record<string, unknown> };

const setBridge = (bridge?: Record<string, unknown>): void => {
  (window as BridgeHost).__TW_TAURI_BRIDGE__ = bridge;
};

const exampleNetwork: GraphNetworkLite = {
  nodes: [
    { id: "Node A", title: "Node A", degree: 3, nodeType: "note" },
    { id: "Node B", title: "Node B", degree: 2, nodeType: "project" },
    { id: "Node C", title: "Node C", degree: 1, nodeType: "note" },
  ],
  edges: [
    { source: "Node A", target: "Node B", relation: "wikilink" },
    { source: "Node B", target: "Node C", relation: "tag" },
  ],
  stats: { nodeCount: 3, edgeCount: 2 },
};

const exampleDetail: GraphDetailLite = {
  title: "Node A",
  tags: ["project", "research"],
  outgoing: ["Node B"],
  backlinks: [{ title: "Node C", snippet: "Links to Node A for context." }],
};

describe("tiddly-graph bridge runtime", () => {
  afterEach(() => {
    cleanup();
    setBridge(undefined);
    resetGraphStoreForTests();
    vi.restoreAllMocks();
  });

  it("bridge resolver throws when graph_network is missing", () => {
    setBridge({ graph_node_detail: vi.fn().mockResolvedValue(exampleDetail) });
    expect(() => requireGraphBridge()).toThrow(/graph_network API is missing/i);
  });

  it("bridge resolver throws when graph_node_detail is missing", () => {
    setBridge({ graph_network: vi.fn().mockResolvedValue(exampleNetwork) });
    expect(() => requireGraphBridge()).toThrow(/graph_node_detail API is missing/i);
  });

  it("network/detail loaders call bridge", async () => {
    const graphNetwork = vi.fn().mockResolvedValue(exampleNetwork);
    const graphNodeDetail = vi.fn().mockResolvedValue(exampleDetail);
    setBridge({ graph_network: graphNetwork, graph_node_detail: graphNodeDetail });
    await expect(loadGraphNetwork()).resolves.toEqual(exampleNetwork);
    await expect(loadGraphNodeDetail("Node A")).resolves.toEqual(exampleDetail);
    expect(graphNetwork).toHaveBeenCalledTimes(1);
    expect(graphNodeDetail).toHaveBeenCalledWith("Node A");
  });
});

describe("GraphPage + GraphInspector", () => {
  afterEach(() => {
    cleanup();
    setBridge(undefined);
    resetGraphStoreForTests();
    vi.restoreAllMocks();
  });

  const openPage = (network: GraphNetworkLite) => {
    const graphNetwork = vi.fn().mockResolvedValue(network);
    setBridge({ graph_network: graphNetwork, graph_node_detail: vi.fn().mockResolvedValue(exampleDetail) });
    return { graphNetwork, page: render(React.createElement(GraphPage, { navigate: vi.fn() })) };
  };

  it("says in plain words how many notes and links there are", async () => {
    openPage(exampleNetwork);
    await screen.findByText("3 notes, 1 link, 1 tag");
    expect(screen.queryByText(/in another note to link them/)).toBeNull();
    expect(screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Zoom out",
      "Zoom in",
      "Fit the whole graph",
    ]);
  });

  it("tells how to make a link when notes have none, and what the page is for when there are no notes", async () => {
    const notes = exampleNetwork.nodes.slice(0, 2);
    const { page } = openPage({ nodes: notes, edges: [], stats: { nodeCount: 2, edgeCount: 0 } });
    await screen.findByText("2 notes, no links yet");
    expect(screen.getByText(/in another note to link them/)).toBeTruthy();
    page.unmount();
    resetGraphStoreForTests();

    openPage({ nodes: [], edges: [], stats: { nodeCount: 0, edgeCount: 0 } });
    await screen.findByText("No notes yet");
  });

  it("asks for the network again on each visit, so a new link shows", async () => {
    const { graphNetwork, page } = openPage({ ...exampleNetwork, edges: [] });
    await screen.findByText("3 notes, no links yet");
    page.unmount();
    graphNetwork.mockResolvedValue(exampleNetwork);
    render(React.createElement(GraphPage, { navigate: vi.fn() }));
    await screen.findByText("3 notes, 1 link, 1 tag");
  });

  it("lets go of a selected note that is gone when the graph loads again", async () => {
    const { graphNetwork, page } = openPage(exampleNetwork);
    await screen.findByText("3 notes, 1 link, 1 tag");
    act(() => selectGraphNode("Node A"));
    expect(screen.getByRole("status").textContent).toBe("Selected Node A. 1 link.");
    page.unmount();
    graphNetwork.mockResolvedValue({ ...exampleNetwork, nodes: exampleNetwork.nodes.slice(1) });
    render(React.createElement(GraphPage, { navigate: vi.fn() }));
    await screen.findByText("2 notes, no links yet, 1 tag");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("keeps a selected tag, which has no note, when the graph loads again", async () => {
    const tagged = { ...exampleNetwork, edges: [{ source: "Node A", target: "trip", relation: "tag" as const }] };
    const { graphNetwork, page } = openPage(tagged);
    await screen.findByText("3 notes, no links yet, 1 tag");
    act(() => selectGraphNode("trip"));
    page.unmount();
    graphNetwork.mockResolvedValue({ ...tagged, nodes: tagged.nodes.slice(0, 2) });
    render(React.createElement(GraphPage, { navigate: vi.fn() }));
    await screen.findByText("2 notes, no links yet, 1 tag");
    expect(screen.getByRole("status").textContent).toBe("Selected trip. Tag on 1 note.");
  });

  it("says that a large graph is being drawn, before the slow layout starts", async () => {
    const nodes = Array.from({ length: 600 }, (_, i) => ({ id: `N${i}`, title: `N${i}`, degree: 0, nodeType: "note" }));
    openPage({ nodes, edges: [], stats: { nodeCount: 600, edgeCount: 0 } });
    await screen.findByText("Drawing the graph…");
    await waitFor(() => expect(screen.queryByText("Drawing the graph…")).toBeNull());
  });

  it("offers another try when the network does not load", async () => {
    const graphNetwork = vi.fn().mockRejectedValueOnce(new Error("locked")).mockResolvedValue(exampleNetwork);
    setBridge({ graph_network: graphNetwork, graph_node_detail: vi.fn() });
    render(React.createElement(GraphPage, { navigate: vi.fn() }));
    expect((await screen.findByRole("alert")).textContent).toContain("locked");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("3 notes, 1 link, 1 tag");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("inspector tabs switch and filters change visible counts", async () => {
    setBridge({
      graph_network: vi.fn().mockResolvedValue(exampleNetwork),
      graph_node_detail: vi.fn().mockResolvedValue(exampleDetail),
    });
    render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate: vi.fn() }),
        React.createElement(GraphInspector, { navigate: vi.fn() }),
      ),
    );

    await screen.findByText("Node", {}, { timeout: 1000 });
    fireEvent.click(screen.getByText("Filter"));
    fireEvent.change(screen.getByLabelText("Relation"), { target: { value: "tag" } });
    await screen.findByText(/2 visible nodes · 1 visible edges/i, {}, { timeout: 1000 });
    fireEvent.change(screen.getByLabelText("Node type"), { target: { value: "project" } });
    await screen.findByText(/1 visible nodes · 0 visible edges/i, {}, { timeout: 1000 });
  });

  it("node selection fetches detail and analysis shows selected rank", async () => {
    const graphNodeDetail = vi.fn().mockResolvedValue(exampleDetail);
    const navigate = vi.fn();
    setBridge({ graph_network: vi.fn().mockResolvedValue(exampleNetwork), graph_node_detail: graphNodeDetail });
    render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate }),
        React.createElement(GraphInspector, { navigate }),
      ),
    );

    await screen.findByText("3 notes, 1 link, 1 tag");
    selectGraphNode("Node A");
    await waitFor(() => expect(graphNodeDetail).toHaveBeenCalledWith("Node A"), { timeout: 1000 });
    await screen.findByText("project", {}, { timeout: 1000 });
    fireEvent.click(screen.getByText("Analysis"));
    await screen.findByText(/Node A · degree/i, {}, { timeout: 1000 });
  });

  it("inspector from a separate bundle sees selections made by the graph page", async () => {
    setBridge({
      graph_network: vi.fn().mockResolvedValue(exampleNetwork),
      graph_node_detail: vi.fn().mockResolvedValue(exampleDetail),
    });
    vi.resetModules();
    const shellBundle = await import("./graph");
    render(React.createElement(shellBundle.GraphInspector, { navigate: vi.fn() }));

    selectGraphNode("Node A");
    await screen.findByText("project", {}, { timeout: 1000 });
  });

  it("latest selection wins when previous detail request resolves late", async () => {
    let resolveA: ((value: GraphDetailLite) => void) | undefined;
    let resolveB: ((value: GraphDetailLite) => void) | undefined;
    const graphNodeDetail = vi.fn(
      (title: string) =>
        new Promise<GraphDetailLite>((resolve) => {
          if (title === "Node A") resolveA = resolve;
          if (title === "Node B") resolveB = resolve;
        }),
    );

    setBridge({ graph_network: vi.fn().mockResolvedValue(exampleNetwork), graph_node_detail: graphNodeDetail });
    render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate: vi.fn() }),
        React.createElement(GraphInspector, { navigate: vi.fn() }),
      ),
    );

    await screen.findByText("3 notes, 1 link, 1 tag");
    selectGraphNode("Node A");
    selectGraphNode("Node B");

    resolveB?.({
      title: "Node B",
      tags: ["note"],
      outgoing: ["Node C"],
      backlinks: [{ title: "Node A", snippet: "B <- A" }],
    });
    await screen.findByText("Inspected", {}, { timeout: 1000 });

    resolveA?.(exampleDetail);
    await waitFor(
      () => {
        expect(screen.getAllByText("Node B").length).toBeGreaterThan(0);
        expect(screen.getByText("$:/tiddlers/node-b")).toBeTruthy();
      },
      { timeout: 1000 },
    );
  });

  it("shows node detail loading state immediately after selection", async () => {
    const graphNodeDetail = vi.fn(() => new Promise<GraphDetailLite>(() => undefined));
    setBridge({ graph_network: vi.fn().mockResolvedValue(exampleNetwork), graph_node_detail: graphNodeDetail });
    render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate: vi.fn() }),
        React.createElement(GraphInspector, { navigate: vi.fn() }),
      ),
    );

    await screen.findByText("3 notes, 1 link, 1 tag");
    selectGraphNode("Node A");
    await screen.findByText(/Loading node details/i, {}, { timeout: 1000 });
  });

  it("node tab renders inspected, tags, neighborhood and top connections sections", async () => {
    const graphNodeDetail = vi.fn().mockResolvedValue(exampleDetail);
    setBridge({ graph_network: vi.fn().mockResolvedValue(exampleNetwork), graph_node_detail: graphNodeDetail });
    render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate: vi.fn() }),
        React.createElement(GraphInspector, { navigate: vi.fn() }),
      ),
    );

    await screen.findByText("3 notes, 1 link, 1 tag");
    selectGraphNode("Node A");
    await screen.findByText("Inspected", {}, { timeout: 1000 });
    await screen.findByText("Tags", {}, { timeout: 1000 });
    await screen.findByText(/Neighborhood/i, {}, { timeout: 1000 });
    await screen.findByText("Top connections", {}, { timeout: 1000 });
    await screen.findByText("Incoming", {}, { timeout: 1000 });
    await screen.findByText("Outgoing", {}, { timeout: 1000 });
  });

  it("uses tokenized surface classes for graph cards and inspector", async () => {
    setBridge({
      graph_network: vi.fn().mockResolvedValue(exampleNetwork),
      graph_node_detail: vi.fn().mockResolvedValue(exampleDetail),
    });
    const { container } = render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate: vi.fn() }),
        React.createElement(GraphInspector, { navigate: vi.fn() }),
      ),
    );

    await screen.findByText("3 notes, 1 link, 1 tag");
    const graphRoot = container.querySelector("section");
    const inspectorRoot = container.querySelector("aside");
    expect(graphRoot).toBeTruthy();
    expect(inspectorRoot).toBeTruthy();
    expect(graphRoot?.querySelector(".bg-card")).toBeTruthy();
    expect(graphRoot?.querySelector(".bg-white")).toBeNull();
    selectGraphNode("Node A");
    await screen.findByText("Inspected", {}, { timeout: 1000 });
    expect(inspectorRoot?.classList.contains("border-border")).toBe(true);
    expect(inspectorRoot?.querySelector(".bg-card")).toBeTruthy();
    expect(inspectorRoot?.querySelector(".bg-white")).toBeNull();
  });

  it("shows explicit bridge failure without fallback", async () => {
    setBridge({
      graph_network: vi.fn().mockRejectedValue(new Error("forced network failure")),
      graph_node_detail: vi.fn().mockResolvedValue(exampleDetail),
    });
    render(React.createElement(GraphPage, { navigate: vi.fn() }));
    await screen.findByText(/Failed to load graph network: forced network failure/i, {}, { timeout: 1000 });
  });
});

describe("deriveGraphAnalysis", () => {
  it("computes top-degree, distribution and selected summary", () => {
    const analysis = deriveGraphAnalysis(exampleNetwork.nodes, exampleNetwork.edges, "Node B");
    expect(analysis.topDegree[0].title).toBe("Node B");
    expect(analysis.nodeTypeDistribution).toEqual([
      ["note", 2],
      ["project", 1],
    ]);
    expect(analysis.selected?.title).toBe("Node B");
    expect(analysis.selected?.rank).toBe(1);
  });
});
