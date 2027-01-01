/**
 * Pan and zoom maths for the canvas. A view maps world to screen as
 * `screen = world * zoom + (x, y)`. Pure, so it is unit tested in Node.
 */

import type { Point } from "./canvas-core";

export type View = { x: number; y: number; zoom: number };
export type Size = { width: number; height: number };

export const CARD_WIDTH = 220;
/** The height of a card, unless its title needs more. */
export const CARD_HEIGHT = 88;
/** A card's top-left, and its height when it has grown. */
type Card = Point & { height?: number };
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

export const centreOn = (view: View, card: Card, size: Size): View => ({
  zoom: view.zoom,
  x: size.width / 2 - (card.x + CARD_WIDTH / 2) * view.zoom,
  y: size.height / 2 - (card.y + (card.height ?? CARD_HEIGHT) / 2) * view.zoom,
});

export const fitView = (layout: Record<string, Card>, size: Size, padding = 48): View => {
  const points = Object.values(layout);
  if (points.length === 0) return { x: 0, y: 0, zoom: 1 };
  const minX = Math.min(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const width = Math.max(...points.map((p) => p.x)) + CARD_WIDTH - minX;
  const height = Math.max(...points.map((p) => p.y + (p.height ?? CARD_HEIGHT))) - minY;
  const zoom = clampZoom(Math.min(1, (size.width - 2 * padding) / width, (size.height - 2 * padding) / height));
  return {
    zoom,
    x: size.width / 2 - (minX + width / 2) * zoom,
    y: size.height / 2 - (minY + height / 2) * zoom,
  };
};

/** The two points where the line between two cards' centres leaves each card. */
export const edgeEnds = (from: Card, to: Card): { from: Point; to: Point } => {
  const [h, k] = [from.height ?? CARD_HEIGHT, to.height ?? CARD_HEIGHT];
  const a = { x: from.x + CARD_WIDTH / 2, y: from.y + h / 2 };
  const b = { x: to.x + CARD_WIDTH / 2, y: to.y + k / 2 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  /** How far along the line, from a card's centre, its border is. */
  const exit = (height: number) =>
    Math.min(dx ? CARD_WIDTH / 2 / Math.abs(dx) : Infinity, dy ? height / 2 / Math.abs(dy) : Infinity);
  const [s, t] = [exit(h), exit(k)];
  return { from: { x: a.x + dx * s, y: a.y + dy * s }, to: { x: b.x - dx * t, y: b.y - dy * t } };
};
