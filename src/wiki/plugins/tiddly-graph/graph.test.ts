import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GraphInspector,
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

  it("finds a note by name with the keyboard and says what was selected", async () => {
    const user = userEvent.setup();
    openPage(exampleNetwork);
    await user.type(await screen.findByRole("combobox", { name: "Find a note" }), "node a");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(screen.getByText("Selected Node A. 1 link.")).toBeTruthy();
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("closes the list of names on Escape", async () => {
    const user = userEvent.setup();
    openPage(exampleNetwork);
    await user.click(await screen.findByRole("combobox", { name: "Find a note" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Node B2",
      "Node A1",
      "Node Ctag",
    ]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("switches tags off and on from the legend", async () => {
    const user = userEvent.setup();
    openPage({
      ...exampleNetwork,
      edges: [...exampleNetwork.edges, { source: "Node A", target: "project", relation: "tag" }],
    });
    const tags = await screen.findByRole("button", { name: "Show tags" });
    await user.click(tags);
    expect(tags.getAttribute("aria-pressed")).toBe("false");
    await user.type(screen.getByRole("combobox", { name: "Find a note" }), "project");
    expect(screen.getByText("No note by that name")).toBeTruthy();
  });

  it("asks for the network again on each visit, so a new link shows", async () => {
    const { graphNetwork, page } = openPage({ ...exampleNetwork, edges: [] });
    await screen.findByText("3 notes, no links yet");
    page.unmount();
    graphNetwork.mockResolvedValue(exampleNetwork);
    render(React.createElement(GraphPage, { navigate: vi.fn() }));
    await screen.findByText("3 notes, 1 link, 1 tag");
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

  const openPanel = () => {
    setBridge({
      graph_network: vi.fn().mockResolvedValue(exampleNetwork),
      graph_node_detail: vi.fn().mockImplementation(async (title: string) => ({ ...exampleDetail, title })),
    });
    return render(
      React.createElement(
        React.Fragment,
        undefined,
        React.createElement(GraphPage, { navigate: vi.fn() }),
        React.createElement(GraphInspector, { navigate: vi.fn() }),
      ),
    );
  };

  it("lists the most linked notes, and choosing one shows its links", async () => {
    openPanel();
    await screen.findByText("Most linked");
    expect(screen.getByText("Notes").nextSibling?.textContent).toBe("3");
    expect(screen.getByText("Not linked").nextSibling?.textContent).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: /^Node A/ }));
    await screen.findByText("Linked from");
    expect(screen.getByRole("heading", { name: "Node A" })).toBeTruthy();
    expect(screen.getByText("1 link")).toBeTruthy();
    expect(screen.getByText("Links to Node A for context.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Node B/ }));
    await screen.findByRole("heading", { name: "Node B" });
  });

  it("opens the selected note on its own, and offers that only for a node with a note", async () => {
    const opened = vi.fn();
    window.addEventListener("tiddly-shell:navigate-open-solo", (event) => opened((event as CustomEvent).detail.title), {
      once: true,
    });
    openPanel();
    await screen.findByText("Most linked");
    act(() => selectGraphNode("project"));
    await screen.findByRole("heading", { name: "project" });
    expect(screen.queryByRole("button", { name: "Open note" })).toBeNull();

    act(() => selectGraphNode("Node A"));
    fireEvent.click(await screen.findByRole("button", { name: "Open note" }));
    expect(opened).toHaveBeenCalledWith("Node A");
  });

  it("shows the selection on the page when no details panel is on screen", async () => {
    openPage(exampleNetwork);
    await screen.findByText("3 notes, 1 link, 1 tag");
    act(() => selectGraphNode("Node A"));
    expect(screen.getByRole("button", { name: "Open note" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("button", { name: "Open note" })).toBeNull();
  });

  it("leaves the selection to the details panel when there is one", async () => {
    openPanel();
    await screen.findByText("Most linked");
    act(() => selectGraphNode("Node A"));
    expect(screen.getAllByRole("button", { name: "Open note" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
  });

  it("shows the selection on the page while the details panel is hidden", async () => {
    let resized: (width: number) => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: (entries: Array<{ contentRect: { width: number } }>) => void) {}
        observe(element: Element) {
          if (element.tagName === "ASIDE") resized = (width) => this.callback([{ contentRect: { width } }]);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    openPanel();
    await screen.findByText("Most linked");
    act(() => selectGraphNode("Node A"));
    act(() => resized(0));
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeTruthy();
    act(() => resized(304));
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
    vi.unstubAllGlobals();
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
    await screen.findByText("Linked from");

    resolveA?.(exampleDetail);
    await waitFor(
      () => {
        expect(screen.getAllByText("Node B").length).toBeGreaterThan(0);
        expect(screen.getByRole("heading", { name: "Node B" })).toBeTruthy();
      },
      { timeout: 1000 },
    );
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
