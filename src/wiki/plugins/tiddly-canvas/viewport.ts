/**
 * Pan and zoom maths for the canvas. A view maps world to screen as
 * `screen = world * zoom + (x, y)`. Pure, so it is unit tested in Node.
 */

import type { Layout, Point } from "./canvas-core";

export type View = { x: number; y: number; zoom: number };
export type Size = { width: number; height: number };

export const CARD_WIDTH = 220;
export const CARD_HEIGHT = 88;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;

const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

export const screenToWorld = (view: View, point: Point): Point => ({
  x: (point.x - view.x) / view.zoom,
  y: (point.y - view.y) / view.zoom,
});

export const zoomAt = (view: View, cursor: Point, factor: number): View => {
  const zoom = clampZoom(view.zoom * factor);
  const world = screenToWorld(view, cursor);
  return { zoom, x: cursor.x - world.x * zoom, y: cursor.y - world.y * zoom };
};

export const centreOn = (view: View, card: Point, size: Size): View => ({
  zoom: view.zoom,
  x: size.width / 2 - (card.x + CARD_WIDTH / 2) * view.zoom,
  y: size.height / 2 - (card.y + CARD_HEIGHT / 2) * view.zoom,
});

export const fitView = (layout: Layout, size: Size, padding = 48): View => {
  const points = Object.values(layout);
  if (points.length === 0) return { x: 0, y: 0, zoom: 1 };
  const minX = Math.min(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const width = Math.max(...points.map((p) => p.x)) + CARD_WIDTH - minX;
  const height = Math.max(...points.map((p) => p.y)) + CARD_HEIGHT - minY;
  const zoom = clampZoom(Math.min(1, (size.width - 2 * padding) / width, (size.height - 2 * padding) / height));
  return {
    zoom,
    x: size.width / 2 - (minX + width / 2) * zoom,
    y: size.height / 2 - (minY + height / 2) * zoom,
  };
};

/** The two points where the line between two cards' centres leaves each card. */
export const edgeEnds = (from: Point, to: Point): { from: Point; to: Point } => {
  const a = { x: from.x + CARD_WIDTH / 2, y: from.y + CARD_HEIGHT / 2 };
  const b = { x: to.x + CARD_WIDTH / 2, y: to.y + CARD_HEIGHT / 2 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.min(dx ? CARD_WIDTH / 2 / Math.abs(dx) : Infinity, dy ? CARD_HEIGHT / 2 / Math.abs(dy) : Infinity);
  return { from: { x: a.x + dx * t, y: a.y + dy * t }, to: { x: b.x - dx * t, y: b.y - dy * t } };
};
