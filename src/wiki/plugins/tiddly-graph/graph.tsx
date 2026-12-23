import { useEffect, useMemo, useSyncExternalStore, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { buildGraphModel, type GraphModel } from "./graph-layout";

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

declare const window: Window &
  typeof globalThis & {
    __TW_TAURI_BRIDGE__?: Partial<GraphBridge>;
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

type GraphTab = "node" | "overview";

type GraphStoreState = {
  network: GraphNetworkLite | null;
  networkError: string | null;
  selectedTitle: string;
  detail: GraphDetailLite | null;
  detailLoading: boolean;
  detailError: string | null;
};

const initialState: GraphStoreState = {
  network: null,
  networkError: null,
  selectedTitle: "",
  detail: null,
  detailLoading: false,
  detailError: null,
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

/** Asks for the network again, so a link written since the last visit shows. The old one stays until then. */
export const reloadNetwork = (): void => {
  if (store.networkPending) return;
  store.networkPending = true;
  setState((prev) => ({ ...prev, networkError: null }));
  void loadGraphNetwork()
    .then((network) => {
      // An unchanged network keeps its identity, so the graph is not laid out and fitted again.
      const same = JSON.stringify(network) === JSON.stringify(store.state.network);
      if (same) return;
      setState((prev) => ({ ...prev, network }));
      const { nodes } = buildGraphModel(network, { links: true, tags: true });
      const { selectedTitle } = store.state;
      if (selectedTitle && !nodes.some((node) => node.id === selectedTitle)) selectGraphNode("");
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

/** Selects a node and loads its details; "" clears the selection. */
export const selectGraphNode = (title: string): void => {
  store.detailRequestId += 1;
  if (!title) {
    setState((prev) => ({ ...prev, selectedTitle: "", detail: null, detailLoading: false, detailError: null }));
    return;
  }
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

const subscribe = (listener: () => void): (() => void) => {
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
};

const getSnapshot = (): GraphStoreState => store.state;

export const useGraphStore = (): GraphStoreState => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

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

const EMPTY_NETWORK: GraphNetworkLite = { nodes: [], edges: [], stats: { nodeCount: 0, edgeCount: 0 } };

export const useFullModel = (network: GraphNetworkLite | null): GraphModel =>
  useMemo(() => buildGraphModel(network ?? EMPTY_NETWORK, { links: true, tags: true }), [network]);

function Section({ title, children }: { title?: string; children: ReactNode }): ReactElement {
  return (
    <Card className="insp-sect">
      {title ? <CardHeader className="insp-sect-hd">{title}</CardHeader> : null}
      <CardContent className={title ? undefined : "pt-1 pb-2"}>{children}</CardContent>
    </Card>
  );
}

function NodeRow({ title, note }: { title: string; note?: string | number }): ReactElement {
  return (
    <button type="button" className="bl-item block w-full text-left" onClick={() => selectGraphNode(title)}>
      <span className="bl-item-title">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {typeof note === "number" ? <span className="text-muted-foreground tabular-nums">{note}</span> : null}
      </span>
      {typeof note === "string" ? <span className="bl-item-ctx block">{note}</span> : null}
    </button>
  );
}

function Overview({ model }: { model: GraphModel }): ReactElement | null {
  const { network, networkError } = useGraphStore();
  // Links alone, so the numbers agree with the counts on the page and with a note's own "3 links".
  const notes = useMemo(() => buildGraphModel(network ?? EMPTY_NETWORK, { links: true, tags: false }), [network]);
  const linked = notes.nodes
    .filter((node) => node.degree > 0)
    .sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
    .slice(0, 8);
  const rows: Array<[string, number]> = [
    ["Notes", notes.nodes.length],
    ["Links", notes.edges.length],
    ["Tags", model.nodes.filter((node) => node.kind === "tag").length],
    ["Not linked", notes.nodes.filter((node) => node.degree === 0).length],
  ];
  if (!network) {
    if (!networkError) return null;
    return <p className="p-3.5 text-xs text-muted-foreground">The counts show once the graph loads.</p>;
  }
  return (
    <>
      <Section title="In this wiki">
        {rows.map(([name, count]) => (
          <div key={name} className="insp-row">
            <span className="k">{name}</span>
            <span className="v">{count.toLocaleString("en")}</span>
          </div>
        ))}
      </Section>
      {linked.length > 0 ? (
        <Section title="Most linked">
          {linked.map((node) => (
            <NodeRow key={node.id} title={node.id} note={node.degree} />
          ))}
        </Section>
      ) : null}
    </>
  );
}

interface GraphInspectorProps {
  navigate: (title: string) => void;
}

export const GraphInspector = ({ navigate }: GraphInspectorProps): ReactElement => {
  const [tab, setTab] = useState<GraphTab>("node");
  const snapshot = useGraphStore();
  const model = useFullModel(snapshot.network);
  const nodeConnections = useMemo(
    () => deriveNodeConnections(snapshot.network, snapshot.selectedTitle),
    [snapshot.network, snapshot.selectedTitle],
  );
  useEffect(() => {
    if (snapshot.selectedTitle) setTab("node");
  }, [snapshot.selectedTitle]);
  const maxNeighborhood = Math.max(nodeConnections.incoming, nodeConnections.outgoing, 1);

  return (
    <aside className="flex w-[304px] shrink-0 flex-col overflow-hidden border-l border-border bg-background p-3">
      <Tabs className="insp-tabs">
        <TabsTrigger active={tab === "node"} className="insp-tab" onClick={() => setTab("node")}>
          Node
        </TabsTrigger>
        <TabsTrigger active={tab === "overview"} className="insp-tab" onClick={() => setTab("overview")}>
          Overview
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

        {tab === "overview" && <Overview model={model} />}
      </div>
    </aside>
  );
};
