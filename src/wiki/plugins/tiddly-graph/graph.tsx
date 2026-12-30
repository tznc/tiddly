import { ChartNoAxesColumnIcon, FileTextIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader } from "../components/ui/card";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { buildGraphModel, describeNode, type GraphModel } from "./graph-layout";

export type GraphNodeLite = { id: string; title: string; degree: number; nodeType: string };
export type GraphEdgeLite = { source: string; target: string; relation: "wikilink" | "tag" | "card" };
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

type GraphStoreState = {
  network: GraphNetworkLite | null;
  networkError: string | null;
  selectedTitle: string;
  detail: GraphDetailLite | null;
  detailLoading: boolean;
  detailError: string | null;
  /** How many details panels are on screen. With none, the page shows the selection itself. */
  panels: number;
};

const initialState: GraphStoreState = {
  network: null,
  networkError: null,
  selectedTitle: "",
  detail: null,
  detailLoading: false,
  detailError: null,
  panels: 0,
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

export const resetGraphStoreForTests = (): void => {
  store.state = { ...initialState };
  store.networkPending = false;
  store.detailRequestId = 0;
  emit();
};

/** Counts a details panel in for as long as it is on screen. */
export const registerPanel = (): (() => void) => {
  setState((prev) => ({ ...prev, panels: prev.panels + 1 }));
  return () => setState((prev) => ({ ...prev, panels: Math.max(0, prev.panels - 1) }));
};

/**
 * Opens a note in place of the graph. The shell sends other navigation back to the graph while it is open,
 * so this asks it for the note on its own.
 */
export const openNote = (title: string): void => {
  window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));
};

export const EMPTY_NETWORK: GraphNetworkLite = { nodes: [], edges: [], stats: { nodeCount: 0, edgeCount: 0 } };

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

/** Opens the note behind a node. A tag need not have one. */
export function OpenNoteButton({ title }: { title: string }): ReactElement | null {
  const { network } = useGraphStore();
  if (!network?.nodes.some((node) => node.id === title)) return null;
  return (
    <Button
      type="button"
      className="shrink-0 justify-center border-transparent bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
      onClick={() => openNote(title)}
    >
      Open note
    </Button>
  );
}

function SelectedNode({ model }: { model: GraphModel }): ReactElement {
  const { network, selectedTitle, detail, detailLoading, detailError } = useGraphStore();
  const tags = detail?.tags.filter((tag) => !tag.startsWith("$:/")) ?? [];
  // A link from a note to itself is not drawn or counted.
  const outgoing = detail?.outgoing.filter((title) => title !== selectedTitle) ?? [];
  const backlinks = detail?.backlinks.filter(({ title }) => title !== selectedTitle) ?? [];
  const tagged = network?.edges.filter((edge) => edge.relation === "tag" && edge.target === selectedTitle) ?? [];
  const cards = network?.edges.filter((edge) => edge.relation === "card" && edge.source !== edge.target) ?? [];
  const parents = cards.filter((edge) => edge.source === selectedTitle).map((edge) => edge.target);
  const children = cards.filter((edge) => edge.target === selectedTitle).map((edge) => edge.source);
  return (
    <>
      <Section>
        <h2 className="text-base leading-snug font-semibold break-words text-foreground">{selectedTitle}</h2>
        <p className="mt-0.5 mb-3 text-xs text-muted-foreground">
          {describeNode(network ?? EMPTY_NETWORK, selectedTitle)}
        </p>
        <OpenNoteButton title={selectedTitle} />
      </Section>
      {detailLoading ? <p className="p-3.5 text-xs text-muted-foreground">Loading links…</p> : null}
      {detailError ? (
        <p role="alert" className="p-3.5 text-xs text-destructive">
          {detailError}
        </p>
      ) : null}
      {tagged.length > 0 ? (
        <Section title="Notes with this tag">
          {tagged.map((edge) => (
            <NodeRow key={edge.source} title={edge.source} />
          ))}
        </Section>
      ) : null}
      {parents.length > 0 ? (
        <Section title="Card under">
          {parents.map((title) => (
            <NodeRow key={title} title={title} />
          ))}
        </Section>
      ) : null}
      {children.length > 0 ? (
        <Section title="Child cards">
          {children.map((title) => (
            <NodeRow key={title} title={title} />
          ))}
        </Section>
      ) : null}
      {tags.length > 0 ? (
        <Section title="Tags">
          <div className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <Button key={tag} variant="ghost" className="tag" onClick={() => selectGraphNode(tag)}>
                {tag}
              </Button>
            ))}
          </div>
        </Section>
      ) : null}
      {outgoing.length > 0 ? (
        <Section title="Links to">
          {outgoing.map((title) => (
            <NodeRow
              key={title}
              title={title}
              note={model.nodes.some((node) => node.id === title) ? undefined : "Missing note"}
            />
          ))}
        </Section>
      ) : null}
      {backlinks.length > 0 ? (
        <Section title="Linked from">
          {backlinks.map(({ title, snippet }) => (
            <NodeRow key={title} title={title} note={snippet} />
          ))}
        </Section>
      ) : null}
    </>
  );
}

function Overview({ model }: { model: GraphModel }): ReactElement | null {
  const { network, networkError } = useGraphStore();
  // Links alone, so the numbers agree with the counts on the page and with a note's own "3 links".
  const [notes, joined] = useMemo(() => {
    const all = network ?? EMPTY_NETWORK;
    const links = { ...all, edges: all.edges.filter((edge) => edge.relation === "wikilink") };
    return [links, all].map((shown) => buildGraphModel(shown, { links: true, tags: false }));
  }, [network]);
  const linked = notes.nodes
    .filter((node) => node.degree > 0)
    .sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))
    .slice(0, 8);
  const rows: Array<[string, number]> = [
    ["Notes", notes.nodes.length],
    ["Links", notes.edges.length],
    ["Tags", model.nodes.filter((node) => node.kind === "tag").length],
    ["Not linked", joined.nodes.filter((node) => node.degree === 0).length],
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

/** The graph's side of the details panel. While none is on screen, the page shows the selection instead. */
export const GraphInspector = (_props: { navigate: (title: string) => void }): ReactElement => {
  const { network, selectedTitle } = useGraphStore();
  const [tab, setTab] = useState<"details" | "overview">("overview");
  const model = useFullModel(network);

  const panelRef = useRef<HTMLElement | null>(null);

  // The shell hides the panel with CSS and keeps it mounted, so its width tells whether it is on screen.
  useEffect(() => {
    if (!panelRef.current) return;
    let unregister: (() => void) | undefined = registerPanel();
    const resize = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width > 0) {
        unregister ??= registerPanel();
      } else {
        unregister?.();
        unregister = undefined;
      }
    });
    resize.observe(panelRef.current);
    return () => {
      resize.disconnect();
      unregister?.();
    };
  }, []);
  useEffect(() => setTab(selectedTitle ? "details" : "overview"), [selectedTitle]);

  return (
    <aside
      ref={panelRef}
      className="flex h-full w-[304px] shrink-0 flex-col overflow-hidden border-l border-border bg-background"
    >
      <Tabs className="insp-tabs">
        <TabsTrigger
          active={tab === "details"}
          className="insp-tab disabled:cursor-default disabled:opacity-60"
          disabled={!selectedTitle}
          onClick={() => setTab("details")}
        >
          <FileTextIcon aria-hidden /> Details
        </TabsTrigger>
        <TabsTrigger active={tab === "overview"} className="insp-tab" onClick={() => setTab("overview")}>
          <ChartNoAxesColumnIcon aria-hidden /> Overview
        </TabsTrigger>
      </Tabs>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "details" && selectedTitle ? <SelectedNode model={model} /> : <Overview model={model} />}
      </div>
    </aside>
  );
};
