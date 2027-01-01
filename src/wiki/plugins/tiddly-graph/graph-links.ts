import * as echarts from "echarts/core";

import type { GraphModel, Point } from "./graph-layout";
import type { GraphTheme } from "./graph-theme";

/** Above this, the page draws the links itself: what ECharts keeps for each link takes longer than the line. */
export const TOO_MANY_LINKS = 2000;

const STRENGTH = 0.5;
const DIMMED = 0.12;

type Element = InstanceType<typeof echarts.graphic.Line>;
type Chart = {
  getModel: () => { getSeriesByIndex: (index: number) => unknown };
  getViewOfSeriesModel: (series: unknown) => {
    group: { childAt: (index: number) => { add: (child: Element) => void; remove: (child: Element) => void } };
  };
};

/**
 * Draws the links of a big graph in the group that ECharts zooms, pans and dims with the nodes.
 * Keep one line for each link: a path of many crossing lines takes seconds to paint.
 */
export const createLinks = (chart: echarts.ECharts) => {
  let lines: Element[] = [];
  let shown: unknown[] = [];
  let lit = "";
  let restyle = (): void => undefined;

  /** Makes a line for each link. A line stays for as long as its link and place do, so it stays dimmed too. */
  const place = (model: GraphModel, positions: Map<string, Point>): void => {
    for (const line of lines) line.parent?.remove(line);
    lines = [];
    if (model.edges.length <= TOO_MANY_LINKS) return;
    const inner = chart as unknown as Chart;
    const group = inner.getViewOfSeriesModel(inner.getModel().getSeriesByIndex(0)).group.childAt(0);
    lines = model.edges.map(({ source, target }) => {
      const [from, to] = [positions.get(source), positions.get(target)];
      const line = new echarts.graphic.Line({
        shape: { x1: from?.x, y1: from?.y, x2: to?.x, y2: to?.y },
        silent: true,
        subPixelOptimize: true,
      });
      group.add(line);
      return line;
    });
  };

  const draw = (model: GraphModel, positions: Map<string, Point>, selected: string, theme: GraphTheme): void => {
    if (shown[0] !== model || shown[1] !== positions) place(model, positions);
    shown = [model, positions];
    restyle = () =>
      lines.forEach((line, index) => {
        const { source, target, relation } = model.edges[index];
        const active = source === selected || target === selected;
        const states = [...(line.currentStates ?? [])];
        if (states.length) line.clearStates(true);
        line.useStyle({
          stroke: active ? theme.note : relation === "tag" ? theme.tag : theme.line,
          lineWidth: active ? 1.75 : 1,
          lineDash: relation === "tag" ? [4, 4] : undefined,
          opacity: STRENGTH,
          strokeNoScale: true,
        });
        line.ensureState("blur").style = { opacity: source === lit || target === lit ? STRENGTH : DIMMED };
        if (states.length) line.useStates(states, true);
      });
    restyle();
  };

  /** Keeps the links of one node clear while ECharts dims the rest. */
  const light = (id: string): void => {
    if (id === lit) return;
    lit = id;
    restyle();
  };

  return { draw, light };
};
