import { MaximizeIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { OpenNoteButton, reloadNetwork, selectGraphNode, useFullModel, useGraphStore } from "./graph";
import { FindNote } from "./find-note";
import { GraphChart, type GraphChartHandle } from "./graph-chart";
import { buildGraphModel, describeCounts, describeNode, layoutGraph, type GraphShown } from "./graph-layout";

const GRAPH_SELECT_NODE_EVENT = "tiddly-graph:select-node";

declare const window: Window & typeof globalThis & { __TW_WIKI_IFRAME_PRELOAD__?: boolean };

/** Three steps only, so dragging the window edge does not lay the graph out again and again. */
const roughAspect = (ratio: number): number => (ratio > 1.25 ? 1.5 : ratio < 0.8 ? 0.65 : 1);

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

/** Names a kind of line and switches it on or off. */
function LegendToggle({ kind, on, onToggle }: { kind: "Links" | "Tags"; on: boolean; onToggle: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      aria-pressed={on}
      aria-label={`Show ${kind.toLowerCase()}`}
      title={`Show ${kind.toLowerCase()}`}
      onClick={onToggle}
      className="h-8 gap-1.5 rounded-none px-2.5 py-0 text-[13px] text-foreground aria-[pressed=false]:text-muted-foreground aria-[pressed=false]:line-through aria-[pressed=false]:[&_svg]:opacity-40 pointer-coarse:h-11"
    >
      <svg aria-hidden viewBox="0 0 22 10" className="h-2.5 w-[22px] shrink-0">
        {kind === "Links" ? (
          <>
            <path d="M5 5h12" className="stroke-foreground/40" />
            <circle cx="4" cy="5" r="3.5" className="fill-primary" />
            <circle cx="18" cy="5" r="3.5" className="fill-primary" />
          </>
        ) : (
          <>
            <path d="M0 5h13" strokeDasharray="3 2" className="stroke-chart-3" />
            <rect x="14" y="1.5" width="7" height="7" rx="1.5" className="fill-chart-3" />
          </>
        )}
      </svg>
      {kind}
    </Button>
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
  const positions = useMemo(() => layoutGraph(drawn, aspect), [drawn, aspect]);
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
            model={drawn}
            positions={positions}
            selected={selectedTitle}
            label={`Graph of ${counts}`}
            onSelect={selectGraphNode}
            onOpen={(title) => isNote(title) && navigate(title)}
          />
        ) : (
          <Notice title="Graph canvas unavailable in this environment.">{null}</Notice>
        )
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
            {selectedTitle ? `Selected ${selectedTitle}. ${describeNode(model, selectedTitle)}.` : ""}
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
            <FindNote
              model={drawn}
              onPick={(id) => {
                selectGraphNode(id);
                chartRef.current?.reveal(id);
              }}
            />
          </div>
          <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col items-start gap-2 *:pointer-events-auto max-lg:bottom-12">
            {selectedTitle && panels === 0 ? (
              <div className="flex w-full max-w-md items-center gap-2 rounded-lg border border-border bg-card p-3 shadow-lg">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{selectedTitle}</p>
                  <p className="text-[13px] text-muted-foreground">{describeNode(model, selectedTitle)}</p>
                </div>
                <OpenNoteButton title={selectedTitle} />
                <Button
                  type="button"
                  variant="ghost"
                  aria-label="Clear selection"
                  className="size-9 justify-center p-0 text-muted-foreground pointer-coarse:size-11 [&_svg]:size-4"
                  onClick={() => selectGraphNode("")}
                >
                  <XIcon aria-hidden />
                </Button>
              </div>
            ) : null}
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
                  <LegendToggle
                    kind="Links"
                    on={shown.links}
                    onToggle={() => setShown((prev) => ({ ...prev, links: !prev.links }))}
                  />
                  <LegendToggle
                    kind="Tags"
                    on={shown.tags}
                    onToggle={() => setShown((prev) => ({ ...prev, tags: !prev.tags }))}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
};
