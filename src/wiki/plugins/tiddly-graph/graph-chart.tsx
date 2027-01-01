import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type ReactElement } from "react";
import { GraphChart as GraphSeries } from "echarts/charts";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

import {
  fitZoom,
  LABEL_GAP,
  nodeRadius,
  pickLabels,
  type GraphModel,
  type LabelSpot,
  type Point,
} from "./graph-layout";
import { createLinks, TOO_MANY_LINKS } from "./graph-links";
import { useGraphTheme, type GraphTheme } from "./graph-theme";

echarts.use([GraphSeries, CanvasRenderer]);

const SERIES_ID = "graph";
const FONT_SIZE = 12;
const LABEL_MAX_WIDTH = 150;
/** Nodes shrink and grow a little slower than the distances between them. */
const NODE_SCALE_RATIO = 0.75;

export type GraphChartHandle = {
  zoomBy: (factor: number) => void;
  fit: () => void;
  reveal: (id: string) => void;
  /** Whether a node is in the lower half of the page. */
  isLow: (id: string) => boolean;
};

type GraphChartProps = {
  model: GraphModel;
  positions: Map<string, Point>;
  selected: string;
  label: string;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
};

const middle = (values: number[]): number => (Math.min(...values) + Math.max(...values)) / 2;
/** ECharts widens a span of zero to two units; the chart box has to match it to keep one unit at one pixel. */
const spanOf = (values: number[]): number => Math.max(...values) - Math.min(...values) || 2;

const zoomOf = (chart: echarts.ECharts): number => {
  const [left, right] = [0, 100].map((x) => chart.convertToPixel({ seriesId: SERIES_ID }, [x, 0])?.[0] ?? 0);
  return (right - left) / 100;
};

const measureLabels = (ids: string[], font: string): Map<string, number> => {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return new Map();
  context.font = `500 ${FONT_SIZE}px ${font}`;
  return new Map(ids.map((id) => [id, Math.min(LABEL_MAX_WIDTH, context.measureText(id).width)]));
};

/** For each node, its own index and those of the nodes it links with. */
const neighbourIndexes = ({ nodes, edges }: GraphModel): number[][] => {
  const indexes = new Map(nodes.map(({ id }, index) => [id, index]));
  const around = nodes.map((_, index) => [index]);
  for (const { source, target } of edges) {
    const [from, to] = [indexes.get(source), indexes.get(target)];
    if (from === undefined || to === undefined) continue;
    around[from].push(to);
    around[to].push(from);
  }
  return around;
};

const seriesData = (
  model: GraphModel,
  positions: Map<string, Point>,
  theme: GraphTheme,
  selected: string,
  labels: Set<string>,
  around: number[][] | null,
) => ({
  data: model.nodes.map(({ id, kind, degree }, index) => ({
    id,
    name: id,
    ...positions.get(id),
    symbol: kind === "tag" ? "roundRect" : "circle",
    symbolSize: 2 * nodeRadius(degree) * (kind === "tag" ? 0.86 : 1),
    itemStyle: {
      color: kind === "tag" ? theme.tag : theme.note,
      borderColor: id === selected ? theme.ink : theme.background,
      borderWidth: id === selected ? 2.5 : 1.5,
    },
    label: { show: labels.has(id), fontWeight: id === selected ? 600 : 500 },
    // ECharts copies a node's own label.show into its emphasis, so the series setting alone is not enough.
    // Without its own links, the chart has to be told which nodes stay clear around this one.
    emphasis: { label: { show: true }, ...(around && { focus: around[index] as unknown as "self" }) },
  })),
  links: (around ? [] : model.edges).map(({ source, target, relation }) => {
    const active = source === selected || target === selected;
    return {
      source,
      target,
      // Links cover a dense graph, so only nodes react to the pointer.
      emphasis: { disabled: true },
      lineStyle: {
        color: active ? theme.note : relation === "tag" ? theme.tag : theme.line,
        width: active ? 1.75 : 1,
        type: relation === "tag" ? [4, 4] : "solid",
      },
    };
  }),
});

type NodeItem = { id: string; label: { show: boolean } };
type NodeLabel = {
  ignore: boolean;
  currentStates: string[];
  ensureState: (name: string) => { ignore?: boolean };
  clearStates: (noAnimation: boolean) => void;
  useStates: (states: string[], noAnimation: boolean) => void;
  markRedraw: () => void;
};
type NodeData = {
  count: () => number;
  getRawDataItem: (index: number) => NodeItem;
  getItemGraphicEl: (index: number) => { childAt: (index: number) => { getTextContent: () => NodeLabel } };
};
type Model = { getSeriesByIndex: (index: number) => { getData: () => NodeData } };

/**
 * Shows and hides the labels of the nodes already drawn. `setOption` would build every node and link again,
 * which freezes a large graph. The item is changed too, so a redraw by the chart keeps the labels.
 */
const relabel = (chart: echarts.ECharts, labels: Set<string>): void => {
  const data = (chart as unknown as { getModel: () => Model }).getModel().getSeriesByIndex(0).getData();
  for (let index = 0; index < data.count(); index += 1) {
    const item = data.getRawDataItem(index);
    const show = labels.has(item.id);
    if (item.label.show === show) continue;
    item.label.show = show;
    const label = data.getItemGraphicEl(index).childAt(0).getTextContent();
    const states = [...label.currentStates];
    if (states.length) label.clearStates(true);
    label.ignore = !show;
    // The name of a highlighted node always shows.
    label.ensureState("emphasis").ignore = false;
    if (states.length) label.useStates(states, true);
    label.markRedraw();
  }
};

/** The drawing. It is one image to a screen reader; the page around it lists the same notes as text. */
export const GraphChart = forwardRef<GraphChartHandle, GraphChartProps>(function GraphChart(
  { model, positions, selected, label, onSelect, onOpen },
  ref,
): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const linksRef = useRef<ReturnType<typeof createLinks> | null>(null);
  const hovered = useRef("");
  /** What the chart was last given. While it stays, only labels can differ. */
  const drawn = useRef<unknown[]>([]);
  const theme = useGraphTheme();
  const widths = useMemo(
    () =>
      measureLabels(
        model.nodes.map((node) => node.id),
        theme.font,
      ),
    [model, theme.font],
  );
  const around = useMemo(() => (model.edges.length > TOO_MANY_LINKS ? neighbourIndexes(model) : null), [model]);

  const place = (): void => {
    const chart = chartRef.current;
    if (!chart || positions.size === 0) return;
    const [width, height] = [chart.getWidth(), chart.getHeight()];
    const points = [...positions.values()];
    const [xs, ys] = [points.map((point) => point.x), points.map((point) => point.y)];
    const [boxWidth, boxHeight] = [spanOf(xs), spanOf(ys)];
    // Room for the controls above and below, which stack on a phone, and for half a label at the sides.
    const [top, bottom] = width < 640 ? [124, 132] : [76, 96];
    const free = height - top - bottom;
    const zoom = fitZoom(points, width - 2 * Math.min(88, width * 0.16), free);
    drawn.current = [model, positions, selected, theme];
    chart.setOption({
      series: [
        {
          id: SERIES_ID,
          left: (width - boxWidth) / 2,
          top: top + (free - boxHeight) / 2,
          width: boxWidth,
          height: boxHeight,
          center: [middle(xs), middle(ys)],
          zoom,
          scaleLimit: { min: zoom * 0.6, max: 5 },
          // Pixels map onto the drawn nodes, so the new nodes have to be in place before draw() picks labels.
          ...seriesData(model, positions, theme, selected, new Set(), around),
        },
      ],
    });
    linksRef.current?.draw(model, positions, selected, theme);
  };

  const draw = (): void => {
    // The names around the node under the pointer matter most, then those around the selected one.
    const active = hovered.current || selected;
    const neighbours = new Set(
      model.edges
        .filter(({ source, target }) => source === active || target === active)
        .flatMap(({ source, target }) => [source, target]),
    );
    if (selected) neighbours.add(selected);
    const chart = chartRef.current;
    if (!chart || positions.size === 0) return;
    const nodeScale = (zoomOf(chart) - 1) * NODE_SCALE_RATIO + 1;
    const spots = model.nodes.flatMap(({ id, degree }): LabelSpot[] => {
      const point = positions.get(id);
      if (!point) return [];
      const [x, y] = chart.convertToPixel({ seriesId: SERIES_ID }, [point.x, point.y]);
      if (x < 0 || y < 0 || x > chart.getWidth() || y > chart.getHeight()) return [];
      return [{ id, x, y, degree, radius: nodeRadius(degree) * nodeScale, width: widths.get(id) ?? 0 }];
    });
    const labels = pickLabels(spots, active, neighbours);
    const given = [model, positions, selected, theme];
    if (given.every((value, index) => value === drawn.current[index])) return relabel(chart, labels);
    drawn.current = given;
    chart.setOption({ series: [{ id: SERIES_ID, ...seriesData(model, positions, theme, selected, labels, around) }] });
    linksRef.current?.draw(model, positions, selected, theme);
  };

  // The chart lives as long as the page, so its listeners read the newest props from here.
  const latest = useRef({ place, draw, onSelect, onOpen, size: model.nodes.length });
  latest.current = { place, draw, onSelect, onOpen, size: model.nodes.length };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const chart = echarts.init(container);
    chartRef.current = chart;
    linksRef.current = createLinks(chart);
    chart.on("click", ({ dataType, name }) => latest.current.onSelect(dataType === "node" ? name : ""));
    chart.on("dblclick", ({ dataType, name }) => dataType === "node" && latest.current.onOpen(name));
    chart.getZr().on("click", (event) => !event.target && latest.current.onSelect(""));
    // Picking labels again costs a repaint, so a large graph waits until the zoom or drag pauses.
    let relabel = 0;
    const relabelSoon = (): void => {
      window.clearTimeout(relabel);
      relabel = window.setTimeout(() => latest.current.draw(), latest.current.size > 500 ? 150 : 0);
    };
    chart.on("graphroam", relabelSoon);
    const hover = (id: string): void => {
      if (hovered.current === id) return;
      hovered.current = id;
      linksRef.current?.light(id);
      relabelSoon();
    };
    chart.on("mouseover", ({ dataType, name }) => hover(dataType === "node" ? name : ""));
    chart.on("mouseout", () => hover(""));
    const resize = new ResizeObserver(() => {
      // The first report is the size the chart was made with. Placing the graph again would build it twice.
      if (container.clientWidth === chart.getWidth() && container.clientHeight === chart.getHeight()) return;
      chart.resize();
      latest.current.place();
      latest.current.draw();
    });
    resize.observe(container);
    return () => {
      resize.disconnect();
      window.clearTimeout(relabel);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    chartRef.current?.setOption({
      animation: false,
      stateAnimation: { duration: still ? 0 : 160 },
      series: [
        {
          id: SERIES_ID,
          type: "graph",
          layout: "none",
          roam: true,
          // Else only the box around the notes reacts, which is a dot in a wiki of one note.
          roamTrigger: "global",
          nodeScaleRatio: NODE_SCALE_RATIO,
          label: {
            position: "bottom",
            distance: LABEL_GAP,
            color: theme.ink,
            fontFamily: theme.font,
            fontSize: FONT_SIZE,
            width: LABEL_MAX_WIDTH,
            overflow: "truncate",
            textBorderColor: theme.background,
            textBorderWidth: 3,
          },
          lineStyle: { width: 1, curveness: 0 },
          emphasis: { focus: "adjacency" },
          blur: { itemStyle: { opacity: 0.18 }, label: { opacity: 0.12 }, lineStyle: { opacity: 0.12 } },
        },
      ],
    });
    // A theme switch keeps the reader's place, so it redraws without a new fit. A new chart is placed below.
    if (drawn.current.length) latest.current.draw();
  }, [theme]);

  // A tap leaves its node highlighted, as there is no pointer to move away.
  useEffect(() => {
    if (selected) return;
    chartRef.current?.dispatchAction({ type: "downplay", seriesId: SERIES_ID });
    linksRef.current?.light("");
  }, [selected]);
  useEffect(() => latest.current.place(), [positions]);
  useEffect(() => latest.current.draw(), [model, positions, selected, widths]);

  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (factor) => {
        const chart = chartRef.current;
        if (!chart) return;
        chart.dispatchAction({
          type: "graphRoam",
          seriesId: SERIES_ID,
          zoom: factor,
          originX: chart.getWidth() / 2,
          originY: chart.getHeight() / 2,
        });
      },
      fit: () => {
        latest.current.place();
        latest.current.draw();
      },
      isLow: (id) => {
        const chart = chartRef.current;
        const point = positions.get(id);
        if (!chart || !point) return false;
        return chart.convertToPixel({ seriesId: SERIES_ID }, [point.x, point.y])[1] > chart.getHeight() / 2;
      },
      reveal: (id) => {
        const chart = chartRef.current;
        const point = positions.get(id);
        if (!chart || !point) return;
        const [x, y] = chart.convertToPixel({ seriesId: SERIES_ID }, [point.x, point.y]);
        const inView = x > 80 && y > 80 && x < chart.getWidth() - 80 && y < chart.getHeight() - 80;
        if (inView && zoomOf(chart) > 0.8) return;
        chart.setOption({ series: [{ id: SERIES_ID, center: [point.x, point.y], zoom: 1.2 }] });
        latest.current.draw();
      },
    }),
    [positions],
  );

  // Without touch-none the browser takes a pinch and zooms the whole app.
  return <div ref={containerRef} role="img" aria-label={label} className="absolute inset-0 touch-none" />;
});
