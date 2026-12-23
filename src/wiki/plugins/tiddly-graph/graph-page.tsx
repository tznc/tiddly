import { MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { reloadNetwork, selectGraphNode, useGraphStore } from "./graph";
import { GraphChart, type GraphChartHandle } from "./graph-chart";
import {
  buildGraphModel,
  describeCounts,
  describeNode,
  layoutGraph,
  type GraphModel,
  type Point,
} from "./graph-layout";

const GRAPH_SELECT_NODE_EVENT = "tiddly-graph:select-node";

declare const window: Window & typeof globalThis & { __TW_WIKI_IFRAME_PRELOAD__?: boolean };

/** Three steps only, so dragging the window edge does not lay the graph out again and again. */
const roughAspect = (ratio: number): number => (ratio > 1.25 ? 1.5 : ratio < 0.8 ? 0.65 : 1);

/** Above this many nodes the layout takes long enough to notice. */
const LARGE = 500;
const NO_POSITIONS = new Map<string, Point>();
type Layout = { model: GraphModel; aspect: number; positions: Map<string, Point> };

/** The layout, and whether a newer one is on its way. Until then the page keeps the last one. */
const useLayout = (model: GraphModel, aspect: number): { layout: Layout | null; pending: boolean } => {
  const large = model.nodes.length > LARGE;
  const small = useMemo(
    () => (large ? null : { model, aspect, positions: layoutGraph(model, aspect) }),
    [model, aspect, large],
  );
  const [late, setLate] = useState<Layout | null>(null);
  useEffect(() => {
    if (!large) return;
    // The layout blocks the page, so the first frame is left to paint the message.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setLate({ model, aspect, positions: layoutGraph(model, aspect) }));
    });
    return () => cancelAnimationFrame(frame);
  }, [model, aspect, large]);
  const layout = small ?? late;
  return { layout, pending: layout?.model !== model || layout.aspect !== aspect };
};

function Notice({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="absolute inset-0 grid place-content-center gap-1.5 p-6 text-center">
      <p className="text-base font-medium text-foreground">{title}</p>
      <div className="max-w-[34ch] text-sm text-muted-foreground">{children}</div>
    </div>
  );
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="size-8 justify-center rounded-none p-0 text-muted-foreground pointer-coarse:size-11 [&_svg]:size-4"
    >
      {children}
    </Button>
  );
}

interface GraphPageProps {
  navigate: (title: string) => void;
}

export const GraphPage = ({ navigate }: GraphPageProps): ReactElement => {
  const { network, networkError, selectedTitle, selectedRelation } = useGraphStore();
  const chartRef = useRef<GraphChartHandle | null>(null);
  const pageRef = useRef<HTMLElement | null>(null);
  const [aspect, setAspect] = useState(1.5);
  const canDraw = !/jsdom/i.test(navigator.userAgent);

  useEffect(reloadNetwork, []);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(() => setAspect(roughAspect(page.clientWidth / page.clientHeight)));
    resize.observe(page);
    return () => resize.disconnect();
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

  const model = useMemo(
    () =>
      buildGraphModel(network ?? { nodes: [], edges: [], stats: { nodeCount: 0, edgeCount: 0 } }, {
        links: selectedRelation !== "tag",
        tags: selectedRelation !== "wikilink",
      }),
    [network, selectedRelation],
  );
  const { layout, pending } = useLayout(model, aspect);
  const counts = network ? describeCounts(network) : "";
  const exampleTitle = (network?.nodes ?? []).reduce(
    (shortest, { title }) => (shortest && shortest.length <= title.length ? shortest : title),
    "",
  );
  const isNote = (title: string): boolean => network?.nodes.some((node) => node.id === title) ?? false;

  return (
    <section
      ref={pageRef}
      aria-label="Graph"
      className="tiddly-graph-page absolute inset-0 overflow-hidden bg-background"
    >
      {network && network.nodes.length > 0 ? (
        canDraw ? (
          <GraphChart
            ref={chartRef}
            model={layout?.model ?? model}
            positions={layout?.positions ?? NO_POSITIONS}
            selected={selectedTitle}
            label={`Graph of ${counts}`}
            onSelect={selectGraphNode}
            onOpen={(title) => isNote(title) && navigate(title)}
          />
        ) : (
          <Notice title="Graph canvas unavailable in this environment.">{null}</Notice>
        )
      ) : null}

      {pending ? (
        <div className="pointer-events-none absolute inset-0 grid place-content-center">
          <p className="rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground">
            Drawing the graph…
          </p>
        </div>
      ) : null}
      {networkError ? (
        <Notice title="The graph did not load">
          <p role="alert">{networkError}</p>
          <Button type="button" className="mt-3" onClick={reloadNetwork}>
            Try again
          </Button>
        </Notice>
      ) : null}
      {network?.nodes.length === 0 ? (
        <Notice title="No notes yet">Notes you write show up here, joined by the links between them.</Notice>
      ) : null}

      {network && network.nodes.length > 0 ? (
        <>
          <p role="status" className="sr-only">
            {selectedTitle ? `Selected ${selectedTitle}. ${describeNode(network, selectedTitle)}.` : ""}
          </p>
          <div className="pointer-events-none absolute inset-x-4 top-4 flex items-start justify-between gap-x-6 gap-y-2.5 text-[13px] text-muted-foreground *:pointer-events-auto max-md:flex-col-reverse">
            <div className="rounded-md bg-background/85">
              <p>{counts}</p>
              {network.edges.length === 0 && network.nodes.length > 1 ? (
                <p className="mt-1">
                  Write <code className="font-mono text-foreground">[[{exampleTitle}]]</code> in another note to link
                  them.
                </p>
              ) : null}
            </div>
          </div>
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col items-start gap-2 *:pointer-events-auto max-lg:bottom-12">
            <div className="flex gap-2">
              <div
                role="group"
                aria-label="Zoom"
                className="flex divide-x divide-border overflow-hidden rounded-md border border-border bg-card"
              >
                <ZoomButton label="Zoom out" onClick={() => chartRef.current?.zoomBy(1 / 1.4)}>
                  <MinusIcon aria-hidden />
                </ZoomButton>
                <ZoomButton label="Zoom in" onClick={() => chartRef.current?.zoomBy(1.4)}>
                  <PlusIcon aria-hidden />
                </ZoomButton>
                <ZoomButton label="Fit the whole graph" onClick={() => chartRef.current?.fit()}>
                  <MaximizeIcon aria-hidden />
                </ZoomButton>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};
