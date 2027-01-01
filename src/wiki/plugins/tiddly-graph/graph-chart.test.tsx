import { act, cleanup, render } from "@testing-library/react";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GraphChart, type GraphChartHandle } from "./graph-chart";
import { buildGraphModel, layoutGraph } from "./graph-layout";

const made = vi.hoisted(() => ({ chart: null as unknown, items: 0 }));
vi.mock("echarts/core", async (original) => {
  const real = await original<typeof import("echarts/core")>();
  return {
    ...real,
    init: (element: HTMLElement) => {
      const chart = real.init(element, undefined, { renderer: "svg", width: 800, height: 600 });
      const set = chart.setOption.bind(chart) as (...args: unknown[]) => void;
      chart.setOption = ((option: { series?: Array<{ data?: unknown[]; links?: unknown[] }> }, ...rest: unknown[]) => {
        made.items += (option.series?.[0]?.data?.length ?? 0) + (option.series?.[0]?.links?.length ?? 0);
        set(option, ...rest);
      }) as typeof chart.setOption;
      made.chart = chart;
      return chart;
    },
  };
});
echarts.use([SVGRenderer]);

const ids = Array.from({ length: 60 }, (_, i) => `Note number ${String(i).padStart(2, "0")}`);
const model = buildGraphModel(
  {
    nodes: ids.map((id) => ({ id, title: id, degree: 0, nodeType: "note" })),
    edges: ids.map((id, i) => ({ source: id, target: ids[(i * 7 + 1) % ids.length], relation: "wikilink" as const })),
    stats: { nodeCount: ids.length, edgeCount: ids.length },
  },
  { links: true, tags: true },
);
const positions = layoutGraph(model, 1.5);

type Chart = echarts.ECharts & { trigger: (event: string, params: object) => void };
const chart = (): Chart => made.chart as Chart;
const later = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

const labels = (): string[] => {
  chart().getZr().flush();
  return [...chart().getDom().querySelectorAll("text")].map((text) => text.textContent ?? "").sort();
};

const open = async (shown = model, places = positions) => {
  const handle = createRef<GraphChartHandle>();
  const view = (selected: string, now = shown) => (
    <GraphChart
      ref={handle}
      model={now}
      positions={places}
      selected={selected}
      label="Graph"
      onSelect={vi.fn()}
      onOpen={vi.fn()}
    />
  );
  const page = render(view(""));
  await later();
  const built = made.items;
  made.items = 0;
  return { built, handle, page, select: (id: string, now = shown) => page.rerender(view(id, now)) };
};

const zoom = async (factor: number) => {
  act(
    () =>
      void chart().dispatchAction({ type: "graphRoam", seriesId: "graph", zoom: factor, originX: 400, originY: 300 }),
  );
  await later();
};

const hover = async (id: string) => {
  act(() => chart().trigger(id ? "mouseover" : "mouseout", { dataType: "node", name: id }));
  await later();
};

let report = (): void => undefined;

describe("GraphChart", () => {
  beforeEach(() => {
    made.items = 0;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private changed: () => void) {}
        observe() {
          report = this.changed;
          setTimeout(report, 0);
        }
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: (text: string) => ({ width: text.length * 7 }),
      clearRect: () => undefined,
      fillRect: () => undefined,
      getImageData: () => ({ data: [0, 0, 0, 255] }),
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("builds the notes and links once as it opens, and again only for a new size", async () => {
    const { built } = await open();
    expect(built).toBe(model.nodes.length + model.edges.length);
    act(() => report());
    expect(made.items).toBe(0);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
    act(() => report());
    expect(made.items).toBe(built);
  });

  it("hands no notes or links back to the chart on hover, zoom and pan, and still picks the labels again", async () => {
    await open();
    const rest = labels();
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.length).toBeLessThan(ids.length);

    await zoom(4);
    const near = labels();
    await zoom(1 / 4);
    expect(near).not.toEqual(rest);
    expect(labels()).toEqual(rest);
    act(() => void chart().dispatchAction({ type: "graphRoam", seriesId: "graph", dx: 40, dy: 10 }));
    await later();
    await hover(ids[5]);
    await hover("");
    expect(made.items).toBe(0);
  });

  it("shows the name of a hovered note whose label was left out, and leaves it out again after", async () => {
    await open();
    const rest = labels();
    const hidden = ids.find((id) => !rest.includes(id)) as string;
    const dataIndex = model.nodes.findIndex((node) => node.id === hidden);

    act(() => void chart().dispatchAction({ type: "highlight", seriesId: "graph", dataIndex }));
    await hover(hidden);
    expect(labels()).toContain(hidden);
    act(() => void chart().dispatchAction({ type: "downplay", seriesId: "graph", dataIndex }));
    await hover("");
    expect(labels()).toEqual(rest);
  });

  it("keeps the picked labels when the chart draws itself again", async () => {
    const { handle } = await open();
    const rest = labels();
    await zoom(4);
    const near = labels();
    act(() => void chart().setOption({ series: [{ id: "graph" }] }));
    expect(labels()).toEqual(near);
    act(() => handle.current?.fit());
    await later();
    expect(labels()).toEqual(rest);
  });

  it("draws the selection with its note and links", async () => {
    const { select } = await open();
    select(ids[3]);
    await later();
    expect(made.items).toBeGreaterThan(0);
    expect(labels()).toContain(ids[3]);
  });

  describe("with thousands of links", () => {
    const names = ids.concat(ids.map((id) => `${id} b`));
    const big = buildGraphModel(
      {
        nodes: names.map((id) => ({ id, title: id, degree: 0, nodeType: "note" })),
        edges: names.flatMap((source, i) =>
          Array.from({ length: 25 }, (_, k) => ({
            source,
            target: names[(i + k + 1) % names.length],
            relation: "wikilink" as const,
          })),
        ),
        stats: { nodeCount: names.length, edgeCount: names.length * 25 },
      },
      { links: true, tags: true },
    );
    const places = layoutGraph(big, 1.5);

    const links = () => {
      chart().getZr().flush();
      const count: Record<string, number> = {};
      for (const path of chart().getDom().querySelectorAll("path")) {
        if (!/^M[^A-Z]*L[^A-Z]*$/.test(path.getAttribute("d") ?? "")) continue;
        const strength = path.getAttribute("stroke-opacity") ?? path.getAttribute("opacity") ?? "1";
        count[strength] = (count[strength] ?? 0) + 1;
      }
      return count;
    };
    const point = (id: string, type: "highlight" | "downplay") =>
      act(
        () =>
          void chart().dispatchAction({
            type,
            seriesId: "graph",
            dataIndex: big.nodes.findIndex((node) => node.id === id),
          }),
      );

    it("draws every link, and hands only the notes to the chart", async () => {
      const { built } = await open(big, places);
      expect(big.edges.length).toBeGreaterThan(2000);
      expect(built).toBe(big.nodes.length);
      expect(links()).toEqual({ "0.5": big.edges.length });
    });

    it("keeps the links around a hovered note and dims the rest", async () => {
      await open(big, places);
      point(ids[3], "highlight");
      await hover(ids[3]);
      expect(links()).toEqual({ "0.5": 50, "0.12": big.edges.length - 50 });
      point(ids[3], "downplay");
      await hover("");
      expect(links()).toEqual({ "0.5": big.edges.length });
    });

    it("leaves the links to the chart again when few are left", async () => {
      const { select } = await open(big, places);
      select("", { ...big, edges: big.edges.slice(0, 100) });
      await later();
      expect(links()).toEqual({ "0.5": 100 });
    });
  });
});
