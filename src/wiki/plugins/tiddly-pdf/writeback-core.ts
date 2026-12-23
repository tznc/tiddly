/**
 * Annotation write-back: annotation tiddlers as standard PDF annotations (Highlight for text,
 * Square for regions), described engine-neutrally so the Rust writer (lopdf, in the app) and
 * pdf-lib (published/browser wikis) write identical dictionaries.
 */
import type { Annotation } from "./pdf-core";

/** Write-back setting: `off` keeps annotations in tiddlers only; `sync` also keeps the stored PDF up to date. */
export const WRITE_BACK_TITLE = "$:/config/tiddly-pdf/write-back";
export type WriteBackMode = "off" | "sync";
export const writeBackMode = (text: string | null | undefined): WriteBackMode => (text === "sync" ? "sync" : "off");

/** `/T` (author) on every annotation this app writes; the viewer hides these so they are not drawn twice. */
export const TIDDLY_AUTHOR = "Tiddly";
/** Field on the PDF tiddler naming its last write-back, so the viewer can ignore its own write. */
export const WRITTEN_FIELD = "tiddly-pdf-written";

/** One annotation in PDF user space (points, origin bottom-left), ready for a writer. */
export type AnnotSpec = {
  /** 0-based page index. */
  page: number;
  subtype: "Highlight" | "Square";
  /** [x1, y1, x2, y2]. */
  rect: [number, number, number, number];
  /** Highlights: one [ULx ULy URx URy LLx LLy LRx LRy] quad per line. */
  quadPoints: number[][];
  /** RGB, 0–1. */
  color: [number, number, number];
  contents: string;
  /** `/NM`: `tiddly:<id>`, so a later write replaces it instead of adding a copy. */
  name: string;
  author: string;
};

const COLORS: Record<string, [number, number, number]> = {
  yellow: [0.98, 0.8, 0.08],
  green: [0.29, 0.87, 0.5],
  blue: [0.38, 0.65, 0.98],
  pink: [0.96, 0.45, 0.71],
};

const r2 = (value: number) => Math.round(value * 100) / 100;

/** Maps a point given as fractions of the displayed page to PDF user space (pdf.js `viewport.convertToPdfPoint`). */
export type ToPdf = (x: number, y: number) => [number, number];

export const toAnnotSpec = (annotation: Annotation, toPdf: ToPdf): AnnotSpec => {
  const pt = (x: number, y: number) => toPdf(x, y).map(r2) as [number, number];
  const quads = annotation.rects.map((r) => [
    ...pt(r.x, r.y),
    ...pt(r.x + r.w, r.y),
    ...pt(r.x, r.y + r.h),
    ...pt(r.x + r.w, r.y + r.h),
  ]);
  const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]]);
  const ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]]);
  const region = annotation.kind === "region";
  return {
    page: annotation.page - 1,
    subtype: region ? "Square" : "Highlight",
    rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    quadPoints: region ? [] : quads,
    color: COLORS[annotation.color] ?? COLORS.yellow,
    contents: annotation.comment.trim() || (region ? annotation.quote : ""),
    name: `tiddly:${annotation.title.split("/annotation/").pop()}`,
    author: TIDDLY_AUTHOR,
  };
};

/** pdf.js annotation data (`page.getAnnotations()`) for an annotation this app wrote. */
export const isTiddlyWritten = (data: { titleObj?: { str?: string } }): boolean => data.titleObj?.str === TIDDLY_AUTHOR;

/** Short FNV-1a hash of the specs: the value stored in `tiddly-pdf-written`. */
export const writtenStamp = (specs: AnnotSpec[]): string => {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(specs)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};
