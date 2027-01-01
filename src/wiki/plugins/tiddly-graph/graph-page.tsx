import { MaximizeIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { EMPTY_NETWORK, OpenNoteButton, reloadNetwork, selectGraphNode, useFullModel, useGraphStore } from "./graph";
import { FindNote } from "./find-note";
import { GraphChart, type GraphChartHandle } from "./graph-chart";
import {
  buildGraphModel,
  describeCounts,
  describeNode,
  layoutGraph,
  type GraphModel,
  type GraphShown,
  type Point,
} from "./graph-layout";
import { useGraphTheme } from "./graph-theme";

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
    // The layout blocks the page, so the first frame is left to paint the message. The wait is for the page to
    // reach its width: the details panel narrows it just after it opens, which would lay the graph out twice.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setLate({ model, aspect, positions: layoutGraph(model, aspect) }), 100);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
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
      size="icon"
      className="rounded-none text-muted-foreground"
    >
      {children}
    </Button>
  );
}

/** Names a kind of line and switches it on or off. */
function LegendToggle({ kind, on, onToggle }: { kind: "Links" | "Tags"; on: boolean; onToggle: () => void }) {
  const theme = useGraphTheme();
  return (
    <Button
      type="button"
      variant="ghost"
      aria-pressed={on}
      aria-label={`Show ${kind.toLowerCase()}`}
      title={`Show ${kind.toLowerCase()}`}
      onClick={onToggle}
      className="h-8 gap-1.5 rounded-none px-2.5 py-0 text-[13px] text-foreground aria-[pressed=false]:text-muted-foreground aria-[pressed=false]:line-through aria-[pressed=false]:[&>span]:opacity-40 pointer-coarse:h-11"
    >
      <span aria-hidden className="flex w-[22px] shrink-0 items-center">
        {kind === "Links" ? (
          <>
            <span className="size-[7px] rounded-full" style={{ background: theme.note }} />
            <span className="flex-1 border-t" style={{ borderColor: theme.line }} />
            <span className="size-[7px] rounded-full" style={{ background: theme.note }} />
          </>
        ) : (
          <>
            <span className="mr-px flex-1 border-t border-dashed" style={{ borderColor: theme.tag }} />
            <span className="size-[7px] rounded-[1.5px]" style={{ background: theme.tag }} />
          </>
        )}
      </span>
      {kind}
    </Button>
  );
}

/** The selection, for when no details panel shows it. */
function SelectionCard({ title, about, side }: { title: string; about: string; side: "top" | "bottom" }): ReactElement {
  return (
    <div
      role="group"
      aria-label="Selected"
      data-side={side}
      className="pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-lg border border-border bg-card p-3 shadow-lg"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">{title}</p>
        <p className="text-[13px] text-muted-foreground">{about}</p>
      </div>
      <OpenNoteButton title={title} />
      <Button
        type="button"
        variant="ghost"
        aria-label="Clear selection"
        size="icon"
        className="text-muted-foreground"
        onClick={() => selectGraphNode("")}
      >
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}

interface GraphPageProps {
  navigate: (title: string) => void;
}

export const GraphPage = ({ navigate }: GraphPageProps): ReactElement => {
  const { network, networkError, selectedTitle, panels } = useGraphStore();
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

  const model = useFullModel(network);
  const [shown, setShown] = useState<GraphShown>({ links: true, tags: true });
  const drawn = useMemo(() => (network ? buildGraphModel(network, shown) : model), [network, shown, model]);
  const { layout, pending } = useLayout(drawn, aspect);
  const counts = network ? describeCounts(network) : "";
  const exampleTitle = (network?.nodes ?? []).reduce(
    (shortest, { title }) => (shortest && shortest.length <= title.length ? shortest : title),
    "",
  );
  const toggle = (kind: keyof GraphShown): void => {
    const next = { ...shown, [kind]: !shown[kind] };
    setShown(next);
    // A tag that is no longer drawn cannot stay selected.
    const { nodes } = buildGraphModel(network ?? EMPTY_NETWORK, next);
    if (selectedTitle && !nodes.some((node) => node.id === selectedTitle)) selectGraphNode("");
  };
  const isNote = (title: string): boolean => network?.nodes.some((node) => node.id === title) ?? false;

  const hasCard = selectedTitle !== "" && panels === 0;
  const [onTop, setOnTop] = useState(false);
  // Away from the node: the click that follows a tap would press the card, and a double-click would miss the node.
  useLayoutEffect(() => {
    if (hasCard) setOnTop(chartRef.current?.isLow(selectedTitle) ?? false);
  }, [hasCard, selectedTitle]);
  const card =
    hasCard && network ? (
      <SelectionCard
        title={selectedTitle}
        about={describeNode(network, selectedTitle)}
        side={onTop ? "top" : "bottom"}
      />
    ) : null;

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
            model={layout?.model ?? drawn}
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
          <div className="pointer-events-none absolute inset-x-4 top-4 flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-x-6 gap-y-2.5 text-[13px] text-muted-foreground *:pointer-events-auto max-md:flex-col-reverse">
              <div className="rounded-md bg-background/85">
                <p>{counts}</p>
                {network.edges.length === 0 && network.nodes.length > 1 ? (
                  <p className="mt-1">
                    Write <code className="font-mono text-foreground">[[{exampleTitle}]]</code> in another note to link
                    them.
                  </p>
                ) : null}
              </div>
              <FindNote
                network={network}
                model={drawn}
                onPick={(id) => {
                  selectGraphNode(id);
                  chartRef.current?.reveal(id);
                }}
              />
            </div>
            {onTop ? card : null}
          </div>
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col items-start gap-2 *:pointer-events-auto max-lg:bottom-12">
            {onTop ? null : card}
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
              {network.edges.length > 0 ? (
                <div
                  role="group"
                  aria-label="Show"
                  className="flex divide-x divide-border overflow-hidden rounded-md border border-border bg-card"
                >
                  <LegendToggle kind="Links" on={shown.links} onToggle={() => toggle("links")} />
                  <LegendToggle kind="Tags" on={shown.tags} onToggle={() => toggle("tags")} />
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};
