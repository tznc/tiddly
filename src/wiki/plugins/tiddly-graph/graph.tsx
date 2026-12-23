import { useEffect, useMemo, useRef, useSyncExternalStore, useState, type ReactElement } from "react";
import * as echarts from "echarts";

import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { Tabs, TabsTrigger } from "../components/ui/tabs";

export type GraphNodeLite = { id: string; title: string; degree: number; nodeType: string };
export type GraphEdgeLite = { source: string; target: string; relation: "wikilink" | "tag" };
export type GraphNetworkLite = {
  nodes: GraphNodeLite[];
  edges: GraphEdgeLite[];
  stats: { nodeCount: number; edgeCount: number };
};
export type GraphDetailLite = {
  title: string;
  tags: string[];
  outgoing: string[];
  backlinks: Array<{ title: string; snippet: string }>;
};

type GraphBridge = {
  graph_network: () => Promise<GraphNetworkLite>;
  graph_node_detail: (title: string) => Promise<GraphDetailLite>;
};

const GRAPH_SELECT_NODE_EVENT = "tiddly-graph:select-node";

declare const window: Window &
  typeof globalThis & {
    __TW_TAURI_BRIDGE__?: Partial<GraphBridge>;
    __TW_WIKI_IFRAME_PRELOAD__?: boolean;
  };

const BRIDGE_MISSING_ERROR = "Graph bridge is unavailable: window.__TW_TAURI_BRIDGE__ is missing.";
const GRAPH_NETWORK_MISSING_ERROR = "Graph bridge is unavailable: graph_network API is missing.";
const GRAPH_NODE_DETAIL_MISSING_ERROR = "Graph bridge is unavailable: graph_node_detail API is missing.";

export const requireGraphBridge = (): GraphBridge => {
  const bridge = window.__TW_TAURI_BRIDGE__;
  if (!bridge) throw new Error(BRIDGE_MISSING_ERROR);
  if (typeof bridge.graph_network !== "function") throw new Error(GRAPH_NETWORK_MISSING_ERROR);
  if (typeof bridge.graph_node_detail !== "function") throw new Error(GRAPH_NODE_DETAIL_MISSING_ERROR);
  return bridge as GraphBridge;
};

export const loadGraphNetwork = async (): Promise<GraphNetworkLite> => {
  const bridge = requireGraphBridge();
  return bridge.graph_network();
};

export const loadGraphNodeDetail = async (title: string): Promise<GraphDetailLite> => {
  const bridge = requireGraphBridge();
  return bridge.graph_node_detail(title);
};

const graphErrorMessage = (prefix: string, error: unknown): string => {
  if (error instanceof Error && error.message) return `${prefix}: ${error.message}`;
  return `${prefix}: ${String(error)}`;
};

type GraphTab = "node" | "filter" | "analysis";

type GraphStoreState = {
  network: GraphNetworkLite | null;
  networkError: string | null;
  selectedTitle: string;
  detail: GraphDetailLite | null;
  detailLoading: boolean;
  detailError: string | null;
  selectedNodeType: "all" | string;
  selectedRelation: "all" | "wikilink" | "tag";
};

const initialState: GraphStoreState = {
  network: null,
  networkError: null,
  selectedTitle: "",
  detail: null,
  detailLoading: false,
  detailError: null,
  selectedNodeType: "all",
  selectedRelation: "all",
};

type GraphStore = {
  state: GraphStoreState;
  networkPending: boolean;
  detailRequestId: number;
  listeners: Set<() => void>;
};

// The graph plugin and the shell (GraphInspector) are separate bundles, so each
// gets its own copy of this module. Keep the store on window so both share it.
const storeHost = globalThis as typeof globalThis & { __TIDDLY_GRAPH_STORE__?: GraphStore };
const store: GraphStore = (storeHost.__TIDDLY_GRAPH_STORE__ ??= {
  state: { ...initialState },
  networkPending: false,
  detailRequestId: 0,
  listeners: new Set(),
});

const emit = (): void => {
  store.listeners.forEach((listener) => listener());
};

const setState = (updater: (prev: GraphStoreState) => GraphStoreState): void => {
  store.state = updater(store.state);
  emit();
};

const ensureNetworkLoaded = (): void => {
  if (store.networkPending || store.state.network) return;
  store.networkPending = true;
  setState((prev) => ({ ...prev, networkError: null }));
  void loadGraphNetwork()
    .then((network) => {
      setState((prev) => ({ ...prev, network }));
    })
    .catch((error) => {
      setState((prev) => ({
        ...prev,
        network: null,
        networkError: graphErrorMessage("Failed to load graph network", error),
      }));
    })
    .finally(() => {
      store.networkPending = false;
    });
};

export const parseGraphSelectionTitle = (payload: unknown): string => {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as {
    name?: unknown;
    id?: unknown;
    data?: { id?: unknown; name?: unknown; title?: unknown };
  };
  const candidates = [root.data?.id, root.data?.name, root.data?.title, root.id, root.name];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (trimmed) return trimmed;
  }
  return "";
};

export const selectGraphNode = (title: string): void => {
  if (!title) return;
  store.detailRequestId += 1;
  const requestId = store.detailRequestId;
  setState((prev) => ({ ...prev, selectedTitle: title, detail: null, detailLoading: true, detailError: null }));
  void loadGraphNodeDetail(title)
    .then((detail) => {
      if (requestId !== store.detailRequestId) return;
      setState((prev) => ({ ...prev, detail, detailLoading: false }));
    })
    .catch((error) => {
      if (requestId !== store.detailRequestId) return;
      setState((prev) => ({
        ...prev,
        detail: null,
        detailLoading: false,
        detailError: graphErrorMessage(`Failed to load graph detail for "${title}"`, error),
      }));
    });
};

const setNodeTypeFilter = (nodeType: "all" | string): void => {
  setState((prev) => ({ ...prev, selectedNodeType: nodeType }));
};

const setRelationFilter = (relation: "all" | "wikilink" | "tag"): void => {
  setState((prev) => ({ ...prev, selectedRelation: relation }));
};

const subscribe = (listener: () => void): (() => void) => {
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
};

const getSnapshot = (): GraphStoreState => store.state;

const useGraphStore = (): GraphStoreState => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

/** Goes up on every selection, also of the node that is already selected. */
export const useGraphSelectionCount = (): number => useSyncExternalStore(subscribe, () => store.detailRequestId);

export const resetGraphStoreForTests = (): void => {
  store.state = { ...initialState };
  store.networkPending = false;
  store.detailRequestId = 0;
  emit();
};

const toPathSubtitle = (title: string): string => `$:/tiddlers/${title.trim().replace(/\s+/g, "-").toLowerCase()}`;

export const deriveNodeConnections = (network: GraphNetworkLite | null, selectedTitle: string) => {
  if (!network || !selectedTitle)
    return { incoming: 0, outgoing: 0, topConnections: [] as Array<{ title: string; weight: number }> };
  const selectedNode = network.nodes.find((node) => node.title === selectedTitle || node.id === selectedTitle);
  if (!selectedNode)
    return { incoming: 0, outgoing: 0, topConnections: [] as Array<{ title: string; weight: number }> };

  const incomingEdges = network.edges.filter((edge) => edge.target === selectedNode.id);
  const outgoingEdges = network.edges.filter((edge) => edge.source === selectedNode.id);
  const weightByNode = new Map<string, number>();
  for (const edge of incomingEdges) {
    weightByNode.set(edge.source, (weightByNode.get(edge.source) ?? 0) + 1);
  }
  for (const edge of outgoingEdges) {
    weightByNode.set(edge.target, (weightByNode.get(edge.target) ?? 0) + 1);
  }

  const titleById = new Map(network.nodes.map((node) => [node.id, node.title]));
  const topConnections = [...weightByNode.entries()]
    .map(([nodeId, weight]) => ({ title: titleById.get(nodeId) ?? nodeId, weight }))
    .sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title))
    .slice(0, 5);

  return {
    incoming: incomingEdges.length,
    outgoing: outgoingEdges.length,
    topConnections,
  };
};

const deriveGraphView = (snapshot: GraphStoreState) => {
  const network = snapshot.network;
  if (!network) {
    return {
      visibleNodes: [] as GraphNodeLite[],
      visibleEdges: [] as GraphEdgeLite[],
      nodeTypeValues: [] as string[],
      totals: {
        totalNodes: 0,
        totalEdges: 0,
        visibleNodes: 0,
        visibleEdges: 0,
      },
    };
  }

  const edgeByRelation =
    snapshot.selectedRelation === "all"
      ? network.edges
      : network.edges.filter((edge) => edge.relation === snapshot.selectedRelation);
  const linkedNodeIds = new Set<string>();
  for (const edge of edgeByRelation) {
    linkedNodeIds.add(edge.source);
    linkedNodeIds.add(edge.target);
  }

  const visibleNodes = network.nodes.filter((node) => {
    if (snapshot.selectedNodeType !== "all" && node.nodeType !== snapshot.selectedNodeType) return false;
    if (snapshot.selectedRelation !== "all") return linkedNodeIds.has(node.id);
    return true;
  });
  const visibleNodeIdSet = new Set(visibleNodes.map((node) => node.id));
  const visibleEdges = edgeByRelation.filter(
    (edge) => visibleNodeIdSet.has(edge.source) && visibleNodeIdSet.has(edge.target),
  );
  const nodeTypeValues = [...new Set(network.nodes.map((node) => node.nodeType))].sort((a, b) => a.localeCompare(b));

  return {
    visibleNodes,
    visibleEdges,
    nodeTypeValues,
    totals: {
      totalNodes: network.stats.nodeCount,
      totalEdges: network.stats.edgeCount,
      visibleNodes: visibleNodes.length,
      visibleEdges: visibleEdges.length,
    },
  };
};

export const deriveGraphAnalysis = (nodes: GraphNodeLite[], edges: GraphEdgeLite[], selectedTitle: string) => {
  const degreeMap = new Map<string, number>();
  for (const node of nodes) degreeMap.set(node.id, 0);
  for (const edge of edges) {
    degreeMap.set(edge.source, (degreeMap.get(edge.source) ?? 0) + 1);
    degreeMap.set(edge.target, (degreeMap.get(edge.target) ?? 0) + 1);
  }

  const topDegree = nodes
    .map((node) => ({ title: node.title, degree: degreeMap.get(node.id) ?? 0 }))
    .sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title))
    .slice(0, 5);

  const nodeTypeDistribution = new Map<string, number>();
  for (const node of nodes) {
    nodeTypeDistribution.set(node.nodeType, (nodeTypeDistribution.get(node.nodeType) ?? 0) + 1);
  }

  const selectedNode = nodes.find((node) => node.title === selectedTitle || node.id === selectedTitle) ?? null;
  const selectedDegree = selectedNode ? (degreeMap.get(selectedNode.id) ?? 0) : 0;
  const rank = selectedNode
    ? topDegree.length === 0
      ? 1
      : 1 + [...degreeMap.values()].filter((degree) => degree > selectedDegree).length
    : 0;

  return {
    totals: { nodes: nodes.length, edges: edges.length },
    topDegree,
    nodeTypeDistribution: [...nodeTypeDistribution.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    selected: selectedNode
      ? {
          title: selectedNode.title,
          degree: selectedDegree,
          rank,
        }
      : null,
  };
};

interface GraphPageProps {
  navigate: (title: string) => void;
}

export const GraphPage = ({ navigate: _navigate }: GraphPageProps): ReactElement => {
  const snapshot = useGraphStore();
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    ensureNetworkLoaded();
  }, []);

  useEffect(() => {
    if (!window.__TW_WIKI_IFRAME_PRELOAD__) return;
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<{ title?: unknown }>).detail;
      const title = typeof detail?.title === "string" ? detail.title.trim() : "";
      if (title) selectGraphNode(title);
    };
    window.addEventListener(GRAPH_SELECT_NODE_EVENT, handler);
    return () => window.removeEventListener(GRAPH_SELECT_NODE_EVENT, handler);
  }, []);

  const derived = useMemo(() => deriveGraphView(snapshot), [snapshot]);
  const canRenderChart = !/jsdom/i.test(navigator.userAgent);

  useEffect(() => {
    if (!canRenderChart) return;
    const container = chartContainerRef.current;
    if (!container) return;
    const chart = echarts.init(container);
    chartRef.current = chart;
    chart.on("click", (payload: unknown) => {
      selectGraphNode(parseGraphSelectionTitle(payload));
    });
    const resizes = new ResizeObserver(() => chart.resize());
    resizes.observe(container);
    return () => {
      resizes.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [canRenderChart]);

  useEffect(() => {
    if (!canRenderChart) return;
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption({
      series: [
        {
          type: "graph",
          layout: "force",
          roam: true,
          label: { show: true },
          data: derived.visibleNodes.map((node) => ({
            id: node.id,
            name: node.title,
            symbolSize: 10 + Math.min(24, node.degree * 2),
          })),
          links: derived.visibleEdges.map((edge) => ({ source: edge.source, target: edge.target })),
        },
      ],
    });
    chart.resize();
  }, [canRenderChart, derived.visibleEdges, derived.visibleNodes]);

  return (
    <section className="mx-auto w-full max-w-[1100px] bg-transparent p-4">
      <div className="mb-2 text-lg font-semibold text-foreground">Graph · all tiddlers</div>
      <div className="mb-3 text-sm text-muted-foreground">
        {derived.totals.visibleNodes} visible / {derived.totals.totalNodes} total nodes · {derived.totals.visibleEdges}{" "}
        visible / {derived.totals.totalEdges} total edges
      </div>
      {snapshot.networkError ? (
        <div className="mb-3 rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
          {snapshot.networkError}
        </div>
      ) : null}
      <div className="rounded bg-card p-2">
        {canRenderChart ? (
          <div ref={chartContainerRef} style={{ height: "360px" }} />
        ) : (
          <div className="p-3 text-xs text-muted-foreground">Graph canvas unavailable in this environment.</div>
        )}
      </div>
    </section>
  );
};

interface GraphInspectorProps {
  navigate: (title: string) => void;
}

export const GraphInspector = ({ navigate }: GraphInspectorProps): ReactElement => {
  const [tab, setTab] = useState<GraphTab>("node");
  const snapshot = useGraphStore();
  useEffect(() => {
    ensureNetworkLoaded();
  }, []);

  const derived = useMemo(() => deriveGraphView(snapshot), [snapshot]);
  const analysis = useMemo(
    () => deriveGraphAnalysis(derived.visibleNodes, derived.visibleEdges, snapshot.selectedTitle),
    [derived.visibleNodes, derived.visibleEdges, snapshot.selectedTitle],
  );
  const nodeConnections = useMemo(
    () => deriveNodeConnections(snapshot.network, snapshot.selectedTitle),
    [snapshot.network, snapshot.selectedTitle],
  );
  const maxNeighborhood = Math.max(nodeConnections.incoming, nodeConnections.outgoing, 1);

  return (
    <aside className="flex w-[304px] shrink-0 flex-col overflow-hidden border-l border-border bg-background p-3">
      <Tabs className="insp-tabs">
        <TabsTrigger active={tab === "node"} className="insp-tab" onClick={() => setTab("node")}>
          Node
        </TabsTrigger>
        <TabsTrigger active={tab === "filter"} className="insp-tab" onClick={() => setTab("filter")}>
          Filter
        </TabsTrigger>
        <TabsTrigger active={tab === "analysis"} className="insp-tab" onClick={() => setTab("analysis")}>
          Analysis
        </TabsTrigger>
      </Tabs>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {snapshot.networkError ? (
          <div className="mb-3 rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            {snapshot.networkError}
          </div>
        ) : null}
        {tab === "node" && (
          <div>
            {!snapshot.selectedTitle ? (
              <div className="text-xs text-muted-foreground">Select a node from the graph to inspect details.</div>
            ) : null}
            {snapshot.detailLoading ? (
              <div className="mb-2 text-xs text-muted-foreground">Loading node details…</div>
            ) : null}
            {snapshot.detailError ? (
              <div className="mb-2 rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                {snapshot.detailError}
              </div>
            ) : null}
            {snapshot.detail ? (
              <>
                <Card className="insp-sect">
                  <CardHeader className="insp-sect-hd">Inspected</CardHeader>
                  <CardContent>
                    <div className="text-[13px] font-semibold text-foreground">{snapshot.detail.title}</div>
                    <div className="text-[11px] text-muted-foreground">{toPathSubtitle(snapshot.detail.title)}</div>
                  </CardContent>
                </Card>

                <Card className="insp-sect">
                  <CardHeader className="insp-sect-hd">Tags</CardHeader>
                  <CardContent>
                    <div className="mb-2 flex flex-wrap gap-1">
                      {snapshot.detail.tags.map((tag) => (
                        <Button key={tag} variant="ghost" className="tag" onClick={() => navigate(tag)}>
                          {tag}
                        </Button>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                <Card className="insp-sect">
                  <CardHeader className="insp-sect-hd">
                    Neighborhood · {nodeConnections.incoming + nodeConnections.outgoing}
                  </CardHeader>
                  <CardContent>
                    <div className="mb-2 flex items-center gap-2 text-[12px]">
                      <span className="w-[58px] text-muted-foreground">Outgoing</span>
                      <span className="h-1.5 flex-1 rounded bg-secondary">
                        <span
                          className="block h-full rounded bg-[#6366f1]"
                          style={{ width: `${(nodeConnections.outgoing / maxNeighborhood) * 100}%` }}
                        />
                      </span>
                      <span className="w-6 text-right">{nodeConnections.outgoing}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="w-[58px] text-muted-foreground">Incoming</span>
                      <span className="h-1.5 flex-1 rounded bg-secondary">
                        <span
                          className="block h-full rounded bg-[#0ea5e9]"
                          style={{ width: `${(nodeConnections.incoming / maxNeighborhood) * 100}%` }}
                        />
                      </span>
                      <span className="w-6 text-right">{nodeConnections.incoming}</span>
                    </div>
                  </CardContent>
                </Card>

                <Card className="insp-sect">
                  <CardHeader className="insp-sect-hd">Top connections</CardHeader>
                  <CardContent>
                    {nodeConnections.topConnections.map((entry) => (
                      <div key={entry.title} className="flex items-center justify-between gap-2 py-0.5">
                        <button
                          className="truncate text-left text-[12px] text-foreground hover:underline"
                          onClick={() => navigate(entry.title)}
                        >
                          {entry.title}
                        </button>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{entry.weight}</span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </>
            ) : null}
          </div>
        )}

        {tab === "filter" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="graph-filter-node-type">
              Node type
            </label>
            <select
              id="graph-filter-node-type"
              className="mb-3 w-full rounded border border-border bg-card px-2 py-1 text-[12px] text-foreground"
              value={snapshot.selectedNodeType}
              onChange={(event) => setNodeTypeFilter(event.currentTarget.value)}
            >
              <option value="all">all</option>
              {derived.nodeTypeValues.map((nodeType) => (
                <option key={nodeType} value={nodeType}>
                  {nodeType}
                </option>
              ))}
            </select>

            <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="graph-filter-relation">
              Relation
            </label>
            <select
              id="graph-filter-relation"
              className="mb-3 w-full rounded border border-border bg-card px-2 py-1 text-[12px] text-foreground"
              value={snapshot.selectedRelation}
              onChange={(event) => setRelationFilter(event.currentTarget.value as "all" | "wikilink" | "tag")}
            >
              <option value="all">all</option>
              <option value="wikilink">wikilink</option>
              <option value="tag">tag</option>
            </select>

            <div className="text-xs text-muted-foreground">
              {derived.totals.visibleNodes} visible nodes · {derived.totals.visibleEdges} visible edges
            </div>
          </div>
        )}

        {tab === "analysis" && (
          <div>
            <div className="mb-2 text-xs text-muted-foreground">
              Totals: {analysis.totals.nodes} nodes · {analysis.totals.edges} edges
            </div>
            <div className="mb-1 text-xs font-semibold text-muted-foreground">Top degree</div>
            {analysis.topDegree.map((entry) => (
              <div key={entry.title} className="text-[12px] leading-6">
                {entry.title} · {entry.degree}
              </div>
            ))}
            <div className="mt-2 mb-1 text-xs font-semibold text-muted-foreground">Node types</div>
            {analysis.nodeTypeDistribution.map(([nodeType, count]) => (
              <div key={nodeType} className="text-[12px] leading-6">
                {nodeType} · {count}
              </div>
            ))}
            <div className="mt-2 mb-1 text-xs font-semibold text-muted-foreground">Selected</div>
            {analysis.selected ? (
              <div className="text-[12px] leading-6">
                {analysis.selected.title} · degree {analysis.selected.degree} · rank {analysis.selected.rank}
              </div>
            ) : (
              <div className="text-[12px] text-muted-foreground">No node selected.</div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
