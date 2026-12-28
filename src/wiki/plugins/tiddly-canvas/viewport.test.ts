import { describe, expect, it } from "vitest";

import {
  CARD_HEIGHT,
  CARD_WIDTH,
  centreOn,
  edgeEnds,
  fitView,
  MAX_ZOOM,
  MIN_ZOOM,
  screenToWorld,
  zoomAt,
} from "./viewport";

describe("viewport", () => {
  it("maps screen points to world points", () => {
    expect(screenToWorld({ x: 100, y: 50, zoom: 2 }, { x: 300, y: 250 })).toEqual({ x: 100, y: 100 });
  });

  it("zooms around the cursor, keeping the world point under it fixed", () => {
    const view = { x: 10, y: 20, zoom: 1 };
    const cursor = { x: 200, y: 120 };
    const before = screenToWorld(view, cursor);
    const next = zoomAt(view, cursor, 2);
    expect(next.zoom).toBe(2);
    expect(screenToWorld(next, cursor)).toEqual(before);
  });

  it("clamps zoom", () => {
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 100).zoom).toBe(MAX_ZOOM);
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0 }, 0.001).zoom).toBe(MIN_ZOOM);
  });

  it("fits all cards in view, centred, never zooming past 100%", () => {
    const layout = { A: { x: 0, y: 0 }, B: { x: 1000, y: 500 } };
    const size = { width: 640, height: 480 };
    const view = fitView(layout, size, 40);
    const width = 1000 + CARD_WIDTH;
    expect(view.zoom).toBeCloseTo((640 - 80) / width);
    expect(view.x + (width / 2) * view.zoom).toBeCloseTo(320);
    expect(view.y + ((500 + CARD_HEIGHT) / 2) * view.zoom).toBeCloseTo(240);
    expect(fitView({ A: { x: 0, y: 0 } }, size, 40).zoom).toBe(1);
    const grown = fitView({ A: { x: 0, y: 0, height: 188 }, B: { x: 0, y: 50 } }, size, 40);
    expect(grown.y + (188 / 2) * grown.zoom).toBe(240);
  });

  it("returns the identity view for an empty canvas", () => {
    expect(fitView({}, { width: 640, height: 480 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("centres a card in view at the current zoom", () => {
    const view = centreOn({ x: 0, y: 0, zoom: 2 }, { x: 100, y: 50 }, { width: 600, height: 400 });
    expect(view.zoom).toBe(2);
    expect(view.x + (100 + CARD_WIDTH / 2) * 2).toBe(300);
    expect(view.y + (50 + CARD_HEIGHT / 2) * 2).toBe(200);
    expect(centreOn(view, { x: 0, y: 0, height: 188 }, { width: 600, height: 400 }).y).toBe(200 - 188);
  });

  it("runs an edge between card borders, not centres", () => {
    expect(edgeEnds({ x: 0, y: 0 }, { x: 400, y: 0 })).toEqual({
      from: { x: CARD_WIDTH, y: CARD_HEIGHT / 2 },
      to: { x: 400, y: CARD_HEIGHT / 2 },
    });
    expect(edgeEnds({ x: 0, y: 0 }, { x: 0, y: 300 })).toEqual({
      from: { x: CARD_WIDTH / 2, y: CARD_HEIGHT },
      to: { x: CARD_WIDTH / 2, y: 300 },
    });
    const [tall, below] = [
      { x: 0, y: 0, height: 188 },
      { x: 0, y: 300 },
    ];
    expect([edgeEnds(tall, below).from.y, edgeEnds(below, tall).to.y]).toEqual([188, 188]);
  });
});
