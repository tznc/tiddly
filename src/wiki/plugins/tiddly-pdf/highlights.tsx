import { type Annotation, mergeLineRects, type NormRect, normalizeRects } from "./pdf-core";

export type PageSelection = {
  page: number;
  rects: NormRect[];
  quote: string;
  /** Set for a dragged box; `snapshot` is its PNG data URL. */
  kind?: "region";
  snapshot?: string;
};

const pageOf = (node: Node | null): HTMLElement | null =>
  (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-page]") ?? null;

/** The selection as page-space line rects, or null unless it is non-empty and within one page. */
export const selectionOnPage = (selection: Selection | null): PageSelection | null => {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const page = pageOf(range.startContainer);
  if (!page || page !== pageOf(range.endContainer)) return null;
  const rects = mergeLineRects(normalizeRects(Array.from(range.getClientRects()), page.getBoundingClientRect()));
  const quote = selection.toString().replace(/\s+/g, " ").trim();
  if (rects.length === 0 || !quote) return null;
  return { page: Number(page.dataset.page), rects, quote };
};

const pct = (value: number) => `${value * 100}%`;

/** Saved highlights for one page, positioned in percent so they follow any zoom. */
export const HighlightLayer = ({
  annotations,
  onOpen,
  flash,
}: {
  annotations: Annotation[];
  onOpen: (title: string) => void;
  flash?: string;
}) => (
  <div className="tiddly-pdf-highlights">
    {annotations.flatMap((a) =>
      a.rects.map((r, i) => (
        <button
          type="button"
          key={`${a.title}#${i}`}
          className={`tiddly-pdf-highlight${a.kind === "region" ? " is-region" : ""}${a.title === flash ? " is-flashing" : ""}`}
          data-color={a.color}
          data-annotation={a.title}
          title={a.comment || a.quote}
          aria-label={`Open annotation: ${a.quote || a.title}`}
          style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }}
          onClick={() => onOpen(a.title)}
        />
      )),
    )}
  </div>
);
