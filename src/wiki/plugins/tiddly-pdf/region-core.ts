/**
 * Pure helpers for region annotations: a dragged box on a page, the text under it, and a
 * PNG snapshot of it saved as its own image tiddler.
 */
import type { NormRect } from "./pdf-core";

export type NormPoint = { x: number; y: number };
/** A text run on the page, in page space (0–1). */
export type TextRun = NormRect & { text: string };

/** Drags smaller than this (in page fractions) count as clicks, not regions. */
const MIN_SIZE = 0.01;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const round = (value: number): number => Math.round(value * 10000) / 10000;

export const rectFromPoints = (a: NormPoint, b: NormPoint): NormRect | null => {
  const x0 = clamp01(Math.min(a.x, b.x));
  const y0 = clamp01(Math.min(a.y, b.y));
  const x1 = clamp01(Math.max(a.x, b.x));
  const y1 = clamp01(Math.max(a.y, b.y));
  if (x1 - x0 < MIN_SIZE || y1 - y0 < MIN_SIZE) return null;
  return { x: round(x0), y: round(y0), w: round(x1 - x0), h: round(y1 - y0) };
};

/** Text of the runs centred inside `rect`: runs joined by spaces per line, lines by newlines. */
export const textInRect = (runs: TextRun[], rect: NormRect): string => {
  const inside = runs.filter((run) => {
    const cx = run.x + run.w / 2;
    const cy = run.y + run.h / 2;
    return run.text.trim() && cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;
  });
  const lines: { y: number; h: number; runs: TextRun[] }[] = [];
  for (const run of [...inside].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const centre = run.y + run.h / 2;
    const line = lines.find((l) => Math.abs(l.y + l.h / 2 - centre) < Math.max(l.h, run.h) / 2);
    if (line) line.runs.push(run);
    else lines.push({ y: run.y, h: run.h, runs: [run] });
  }
  return lines
    .map((line) =>
      line.runs
        .sort((a, b) => a.x - b.x)
        .map((run) => run.text.trim())
        .join(" "),
    )
    .join("\n");
};

/** The pixel box of `rect` on a canvas of `width` × `height`, rounded outward. */
export const cropBox = (rect: NormRect, width: number, height: number) => {
  const sx = Math.floor(rect.x * width);
  const sy = Math.floor(rect.y * height);
  return {
    sx,
    sy,
    sw: Math.ceil((rect.x + rect.w) * width) - sx,
    sh: Math.ceil((rect.y + rect.h) * height) - sy,
  };
};

export const snapshotTitle = (annotationTitle: string): string => `${annotationTitle}/snapshot.png`;

/** An image/png tiddler from a `canvas.toDataURL()` string. */
export const snapshotFields = (annotationTitle: string, dataUrl: string, now: string): Record<string, string> => ({
  title: snapshotTitle(annotationTitle),
  type: "image/png",
  text: dataUrl.replace(/^data:image\/png;base64,/, ""),
  "pdf-annotation-of": annotationTitle,
  created: now,
  modified: now,
});
