/**
 * Pure helpers for the PDF viewer: annotation tiddler fields, titles, and the
 * zoom-independent coordinate space (0–1 of the rendered page) highlights are stored in.
 */
import { quoteMarkup as pageQuote } from "../tiddly-browser/note-markup";

export const ANNOTATION_TAG = "pdf-annotation" as const;
export const QUOTE_TEMPLATE_TITLE = "$:/plugins/tiddly-app-pdf/ui/QuoteTemplate" as const;

/** A rect in page space: each value is a fraction (0–1) of the page width or height. */
export type NormRect = { x: number; y: number; w: number; h: number };
export type BoxRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type Annotation = {
  title: string;
  pdfTitle: string;
  page: number;
  rects: NormRect[];
  quote: string;
  color: string;
  comment: string;
  /** `text`: a highlight over selected text; `region`: a dragged box. */
  kind: AnnotationKind;
  /** Title of the region's PNG snapshot tiddler, or "". */
  snapshot: string;
};

export type AnnotationKind = "text" | "region";

type Fields = Record<string, unknown>;

export const isPdfFields = (fields: Fields): boolean =>
  String(fields.type ?? "")
    .trim()
    .toLowerCase() === "application/pdf";

export const annotationTitle = (pdfTitle: string, id: string): string => `${pdfTitle}/annotation/${id}`;

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

/** Timestamp id (`YYYYMMDDHHMMSSmmm`), suffixed `-2`, `-3`, … when it collides. */
export const generateAnnotationId = (date: Date, existingIds: ReadonlySet<string>): string => {
  const base =
    pad(date.getFullYear(), 4) +
    pad(date.getMonth() + 1, 2) +
    pad(date.getDate(), 2) +
    pad(date.getHours(), 2) +
    pad(date.getMinutes(), 2) +
    pad(date.getSeconds(), 2) +
    pad(date.getMilliseconds(), 3);
  let candidate = base;
  for (let n = 2; existingIds.has(candidate); n += 1) candidate = `${base}-${n}`;
  return candidate;
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const round = (value: number): number => Math.round(value * 10000) / 10000;

/** Converts client rects (e.g. a selection's) to page space, clamped to the page; empty rects are dropped. */
export const normalizeRects = (rects: Iterable<BoxRect>, page: BoxRect): NormRect[] => {
  const out: NormRect[] = [];
  for (const rect of rects) {
    const x0 = clamp01((rect.left - page.left) / page.width);
    const y0 = clamp01((rect.top - page.top) / page.height);
    const x1 = clamp01((rect.left + rect.width - page.left) / page.width);
    const y1 = clamp01((rect.top + rect.height - page.top) / page.height);
    if (x1 - x0 <= 0 || y1 - y0 <= 0) continue;
    out.push({
      x: round(x0),
      y: round(y0),
      w: round(x1 - x0),
      h: round(y1 - y0),
    });
  }
  return out;
};

/** Page-space rect → pixel box on a page rendered at `size`. */
export const denormalizeRect = (rect: NormRect, size: { width: number; height: number }): BoxRect => ({
  left: rect.x * size.width,
  top: rect.y * size.height,
  width: rect.w * size.width,
  height: rect.h * size.height,
});

/** Joins rects whose vertical centres are within half a line of each other (one per text run → one per line). */
export const mergeLineRects = (rects: NormRect[]): NormRect[] => {
  const lines: NormRect[] = [];
  for (const rect of [...rects].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const centre = rect.y + rect.h / 2;
    const line = lines.find((l) => Math.abs(l.y + l.h / 2 - centre) < Math.max(l.h, rect.h) / 2);
    if (!line) {
      lines.push({ ...rect });
      continue;
    }
    const x0 = Math.min(line.x, rect.x);
    const y0 = Math.min(line.y, rect.y);
    const x1 = Math.max(line.x + line.w, rect.x + rect.w);
    const y1 = Math.max(line.y + line.h, rect.y + rect.h);
    Object.assign(line, {
      x: round(x0),
      y: round(y0),
      w: round(x1 - x0),
      h: round(y1 - y0),
    });
  }
  return lines;
};

export type AnnotationInput = {
  pdfTitle: string;
  id: string;
  page: number;
  rects: NormRect[];
  quote: string;
  color: string;
  comment: string;
  /** TW timestamp for created/modified. */
  now: string;
  kind?: AnnotationKind;
  snapshot?: string;
};

const stringifyTitleList = (titles: string[]): string =>
  titles.map((title) => (/\s|\[|\]/.test(title) || title.includes(".") ? `[[${title}]]` : title)).join(" ");

export const buildAnnotationFields = (input: AnnotationInput): Record<string, string> => ({
  title: annotationTitle(input.pdfTitle, input.id),
  tags: stringifyTitleList([input.pdfTitle, ANNOTATION_TAG]),
  type: "text/vnd.tiddlywiki",
  text: input.comment,
  "pdf-source": input.pdfTitle,
  "pdf-page": String(input.page),
  "pdf-rects": JSON.stringify(input.rects),
  "pdf-quote": input.quote.trim(),
  "pdf-color": input.color,
  ...(input.kind === "region" ? { "pdf-kind": "region" } : {}),
  ...(input.snapshot ? { "pdf-snapshot": input.snapshot } : {}),
  created: input.now,
  modified: input.now,
});

const isNormRect = (value: unknown): value is NormRect =>
  typeof value === "object" &&
  value !== null &&
  ["x", "y", "w", "h"].every((key) => Number.isFinite((value as Record<string, unknown>)[key]));

export const parseAnnotation = (fields: Fields): Annotation | null => {
  const pdfTitle = String(fields["pdf-source"] ?? "");
  const page = Number(fields["pdf-page"]);
  if (!pdfTitle || !Number.isInteger(page) || page < 1) return null;
  let rects: unknown;
  try {
    rects = JSON.parse(String(fields["pdf-rects"] ?? "[]"));
  } catch {
    return null;
  }
  if (!Array.isArray(rects) || !rects.every(isNormRect)) return null;
  return {
    title: String(fields.title ?? ""),
    pdfTitle,
    page,
    rects,
    quote: String(fields["pdf-quote"] ?? ""),
    color: String(fields["pdf-color"] ?? "yellow"),
    comment: String(fields.text ?? ""),
    kind: fields["pdf-kind"] === "region" ? "region" : "text",
    snapshot: String(fields["pdf-snapshot"] ?? ""),
  };
};

export type AnnotationWiki = {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Fields } | undefined;
};

/** The PDF's annotations, ordered by page, then top to bottom. */
export const listAnnotations = (wiki: AnnotationWiki, pdfTitle: string): Annotation[] =>
  wiki
    .filterTiddlers(`[tag[${ANNOTATION_TAG}]!has[draft.of]]`)
    .map((title) => wiki.getTiddler(title)?.fields)
    .map((fields) => (fields ? parseAnnotation(fields) : null))
    .filter((a): a is Annotation => a !== null && a.pdfTitle === pdfTitle)
    .sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0));

/**
 * What "Quote into note" adds to a note of `type`. Org does not transclude, so an Org note gets the
 * words themselves in a quote block, with a link to the highlight.
 */
export const noteQuote = (type: string, fields: Record<string, string>): string => {
  if (type !== "text/x-org") return quoteMarkup(fields.title);
  const words = (fields["pdf-quote"] ?? "").replace(/\s+/g, " ");
  return pageQuote(type, words, `${fields["pdf-source"]}, p. ${fields["pdf-page"]}`, fields.title);
};

/** Wikitext that quotes an annotation (its highlighted text + a link back) inside a note. */
export const quoteMarkup = (title: string): string =>
  /\{|\}|\|/.test(title)
    ? `<$tiddler tiddler="""${title}"""><$transclude tiddler="${QUOTE_TEMPLATE_TITLE}"/></$tiddler>`
    : `{{${title}||${QUOTE_TEMPLATE_TITLE}}}`;

export const ANNOTATION_COLORS = ["yellow", "green", "blue", "pink"] as const;

/** State tiddler holding the annotation title a PDF viewer should scroll to next. */
export const targetStateTitle = (pdfTitle: string): string => `$:/state/tiddly-pdf/target/${pdfTitle}`;

/** The literature note a PDF opens beside: "<title without .pdf> notes". */
export const literatureNoteTitle = (pdfTitle: string): string => `${pdfTitle.replace(/\.pdf$/i, "")} notes`;

/** A new literature-stage Zettel (tiddly-zettelkasten fields) tagged with its PDF. */
export const literatureNoteFields = (pdfTitle: string, now: string): Record<string, string> => ({
  title: literatureNoteTitle(pdfTitle),
  tags: stringifyTitleList([pdfTitle, "Zettel"]),
  type: "text/vnd.tiddlywiki",
  text: "",
  "note-stage": "literature",
  "zettel-source": pdfTitle,
  created: now,
  modified: now,
});

/** Appends `markup` to note text as its own paragraph. */
export const appendQuote = (text: string, markup: string): string => {
  if (!text.trim()) return `${markup}\n`;
  const gap = text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return `${text}${gap}${markup}\n`;
};
