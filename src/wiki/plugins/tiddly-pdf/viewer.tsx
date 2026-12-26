import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Minus, PanelLeft, Plus } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { HighlightLayer, type PageSelection, selectionOnPage } from "./highlights";
import { ANNOTATION_COLORS, type Annotation, type NormRect } from "./pdf-core";
import { RegionCapture, regionSnapshot, regionText } from "./region";
import { PdfSidebar } from "./sidebar";
import { buildSpecs, hideWrittenAnnotations } from "./writeback";
import { type AnnotSpec, type WriteBackMode, writtenStamp as stampOf } from "./writeback-core";
import { findMatches, type Match, pageText } from "./search-core";
import { markHits } from "./search-marks";

type PdfJsLib = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

export type AnnotateMode = "highlight" | "comment" | "quote";

export type PdfViewerProps = {
  title: string;
  loadDocument: () => Promise<{ pdfjs: PdfJsLib; doc: PDFDocumentProxy }>;
  annotations: Annotation[];
  /** `comment` opens the new annotation; `quote` also quotes it into the open note. */
  /** Absent for a reader who cannot write: nothing is offered for annotating. */
  onCreate?: (selection: PageSelection, color: string, mode: AnnotateMode) => void;
  /** Offer "Quote into note" (a note is open beside the PDF). */
  canQuote?: boolean;
  onOpenAnnotation: (title: string) => void;
  /** Annotation title to scroll to; `onTargetShown` fires once it is in view. */
  target?: string;
  onTargetShown: () => void;
  /** Saves a copy of the PDF with `specs` written in. */
  onExport: (specs: AnnotSpec[]) => Promise<void>;
  /** `sync`: keep the stored PDF's annotations in step with the annotation tiddlers. */
  writeBack: WriteBackMode;
  /** `tiddly-pdf-written` of the stored PDF: the stamp of the annotations it already holds. */
  writtenStamp: string;
  onSync: (specs: AnnotSpec[], stamp: string) => void;
};

/** Annotation edits settle for this long before a sync rewrites the stored PDF. */
const SYNC_DELAY_MS = 1500;

const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
/** Pages within this many viewport heights of the visible area stay rendered. */
const RENDER_MARGIN = "150% 0px";

type PageSize = { width: number; height: number };

export const PdfViewer = ({
  title,
  loadDocument,
  annotations,
  onCreate,
  canQuote,
  onOpenAnnotation,
  target,
  onTargetShown,
  onExport,
  writeBack,
  writtenStamp,
  onSync,
}: PdfViewerProps) => {
  const [state, setState] = useState<{ pdfjs: PdfJsLib; doc: PDFDocumentProxy; base: PageSize } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<(PageSelection & { left: number; top: number }) | null>(null);
  const [flash, setFlash] = useState<string | undefined>();
  const [regionMode, setRegionMode] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const [exporting, setExporting] = useState(false);

  // "Keep the PDF in sync": rewrite the stored PDF once annotation edits settle, unless it already holds them.
  useEffect(() => {
    if (!state || writeBack !== "sync") return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const specs = await buildSpecs(state.doc, annotations);
      const stamp = stampOf(specs);
      if (!cancelled && stamp !== writtenStamp) onSync(specs, stamp);
    }, SYNC_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state, writeBack, annotations, writtenStamp, onSync]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<{ query: string; matches: Match[]; at: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const pageTexts = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    loadDocument()
      .then(async ({ pdfjs, doc }) => {
        loaded = doc;
        const first = await doc.getPage(1);
        const { width, height } = first.getViewport({ scale: 1 });
        if (!cancelled) setState({ pdfjs, doc, base: { width, height } });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      void loaded?.loadingTask.destroy();
    };
  }, [loadDocument]);

  const goTo = useCallback((n: number) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    el?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => setPageInput(String(page)), [page]);

  // Start no wider than the viewer (e.g. in the side pane or on a phone).
  useEffect(() => {
    const width = scrollRef.current?.clientWidth;
    if (state && width && width - 32 < state.base.width) setZoom(Math.max(0.25, (width - 32) / state.base.width));
  }, [state]);

  // Scroll a requested annotation into view and flash it.
  useEffect(() => {
    const root = scrollRef.current;
    const wanted = target && annotations.find((a) => a.title === target);
    if (!root || !state || !wanted) return;
    const el = root.querySelector<HTMLElement>(`[data-page="${wanted.page}"]`);
    if (!el) return;
    root.scrollTop = el.offsetTop + (wanted.rects[0]?.y ?? 0) * el.offsetHeight - 48;
    setFlash(wanted.title);
    onTargetShown();
  }, [target, annotations, state, onTargetShown]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(undefined), 1600);
    return () => clearTimeout(timer);
  }, [flash]);

  const captureSelection = useCallback(() => {
    const selection = window.getSelection();
    const found = selectionOnPage(selection);
    if (!found || !selection) return setPending(null);
    const box = selection.getRangeAt(0).getBoundingClientRect();
    setPending({ ...found, left: box.left, top: box.bottom + 6 });
  }, []);

  // A box dragged in region mode: extract its text and a snapshot now, while the page is rendered.
  const captureRegion = useCallback((n: number, rect: NormRect, pageEl: HTMLElement | null) => {
    if (!pageEl) return;
    const box = pageEl.getBoundingClientRect();
    setPending({
      page: n,
      rects: [rect],
      quote: regionText(pageEl, rect),
      kind: "region",
      snapshot: regionSnapshot(pageEl, rect),
      left: box.left + rect.x * box.width,
      top: box.top + (rect.y + rect.h) * box.height + 6,
    });
  }, []);

  useEffect(() => {
    if (!regionMode) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setRegionMode(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [regionMode]);

  /** Enter runs a new search, or steps to the next hit of the current one (Shift+Enter: previous). */
  const runSearch = useCallback(
    async (step: 1 | -1) => {
      if (!state) return;
      if (search && search.query === query && search.matches.length) {
        const at = (search.at + step + search.matches.length) % search.matches.length;
        setSearch({ ...search, at });
        goTo(search.matches[at].page);
        return;
      }
      setSearching(true);
      // Page text is read once per document and kept, so later searches are instant.
      for (let n = pageTexts.current.length + 1; n <= state.doc.numPages; n += 1) {
        const content = await (await state.doc.getPage(n)).getTextContent();
        pageTexts.current.push(pageText(content.items as { str?: string; hasEOL?: boolean }[]));
      }
      setSearching(false);
      const matches = findMatches(pageTexts.current, query);
      setSearch({ query, matches, at: 0 });
      if (matches.length) goTo(matches[0].page);
    },
    [state, search, query, goTo],
  );

  // Track the page nearest the top of the scroll area.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !state) return;
    const onScroll = () => {
      const top = root.getBoundingClientRect().top;
      let best = 1;
      for (const el of root.querySelectorAll<HTMLElement>("[data-page]")) {
        if (el.getBoundingClientRect().top - top <= root.clientHeight / 3) best = Number(el.dataset.page);
        else break;
      }
      setPage(best);
    };
    const onScrollAll = () => {
      onScroll();
      setPending(null);
    };
    root.addEventListener("scroll", onScrollAll, { passive: true });
    return () => root.removeEventListener("scroll", onScrollAll);
  }, [state]);

  if (error)
    return (
      <div className="tiddly-pdf-error p-3 text-sm">
        Could not open {title}: {error}
      </div>
    );
  if (!state) return <div className="tiddly-pdf-loading p-3 text-sm">Loading {title}…</div>;

  const total = state.doc.numPages;
  const stepZoom = (dir: 1 | -1) => {
    const i = ZOOM_STEPS.findIndex((z) => z >= zoom);
    setZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (i === -1 ? ZOOM_STEPS.length : i) + dir))]);
  };
  const fitWidth = () => {
    const width = scrollRef.current?.clientWidth ?? state.base.width;
    setZoom(Math.max(0.25, (width - 32) / state.base.width));
  };

  return (
    <div className="tiddly-pdf-viewer flex flex-col">
      <div className="tiddly-pdf-toolbar flex flex-wrap items-center gap-1 border-b border-border p-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Contents"
          aria-pressed={sidebar}
          className={sidebar ? "bg-accent" : undefined}
          title="Outline and page thumbnails"
          onClick={() => setSidebar((on) => !on)}
        >
          <PanelLeft aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => goTo(page - 1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <Input
          aria-label="Page number"
          className="w-14 text-center"
          value={pageInput}
          onChange={(e) => setPageInput(e.target.value)}
          onKeyDown={(e) => {
            const n = Number(pageInput);
            if (e.key === "Enter" && Number.isInteger(n) && n >= 1 && n <= total) goTo(n);
          }}
        />
        <span className="text-sm text-muted-foreground">/ {total}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next page"
          disabled={page >= total}
          onClick={() => goTo(page + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
        <span className="mx-1" />
        <Button variant="ghost" size="icon" aria-label="Zoom out" onClick={() => stepZoom(-1)}>
          <Minus aria-hidden />
        </Button>
        <span className="w-12 text-center text-sm">{Math.round(zoom * 100)}%</span>
        <Button variant="ghost" size="icon" aria-label="Zoom in" onClick={() => stepZoom(1)}>
          <Plus aria-hidden />
        </Button>
        <Button variant="ghost" onClick={fitWidth}>
          Fit width
        </Button>
        {onCreate && (
          <Button
            variant="ghost"
            aria-pressed={regionMode}
            className={regionMode ? "bg-accent" : undefined}
            title="Drag a box on a page to annotate a figure or area (Esc to stop)"
            onClick={() => setRegionMode((on) => !on)}
          >
            Region
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Export annotated PDF"
          title="Save a copy of this PDF with its annotations, for other PDF apps"
          disabled={exporting}
          onClick={async () => {
            setExporting(true);
            try {
              await onExport(await buildSpecs(state.doc, annotations));
            } finally {
              setExporting(false);
            }
          }}
        >
          {exporting ? "Exporting…" : "Export"}
        </Button>
        <span className="mx-1" />
        <Input
          aria-label="Search in PDF"
          placeholder="Search"
          className="w-36"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void runSearch(e.shiftKey ? -1 : 1);
            if (e.key === "Escape") {
              setQuery("");
              setSearch(null);
            }
          }}
        />
        {(searching || search) && (
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {searching
              ? "Searching…"
              : search?.matches.length
                ? `${search.at + 1} of ${search.matches.length}`
                : "No matches"}
          </span>
        )}
        {search && search.matches.length > 1 && (
          <>
            <Button variant="ghost" size="icon" aria-label="Previous match" onClick={() => void runSearch(-1)}>
              <ArrowUp aria-hidden />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Next match" onClick={() => void runSearch(1)}>
              <ArrowDown aria-hidden />
            </Button>
          </>
        )}
      </div>
      <div className="tiddly-pdf-body">
        {sidebar && <PdfSidebar doc={state.doc} page={page} onGo={goTo} />}
        <div ref={scrollRef} className="tiddly-pdf-scroll" onMouseUp={captureSelection} onKeyUp={captureSelection}>
          {Array.from({ length: total }, (_, i) => (
            <PdfPage
              key={i + 1}
              pdfjs={state.pdfjs}
              doc={state.doc}
              n={i + 1}
              zoom={zoom}
              base={state.base}
              root={scrollRef}
              annotations={annotations.filter((a) => a.page === i + 1)}
              onOpenAnnotation={onOpenAnnotation}
              flash={flash}
              onRegion={regionMode ? captureRegion : undefined}
              query={search?.matches.length ? search.query : ""}
              currentHit={currentHitOn(search, i + 1)}
            />
          ))}
        </div>
      </div>
      {pending && onCreate && (
        <div
          role="toolbar"
          aria-label={pending.kind === "region" ? "Annotate region" : "Annotate selection"}
          className="tiddly-pdf-popover flex items-center gap-1 rounded-md border border-border p-1 shadow-md"
          // Keep the popover on screen when the selection or box ends near the window's edge.
          style={{
            left: Math.max(8, Math.min(pending.left, window.innerWidth - 280)),
            top: Math.max(8, Math.min(pending.top, window.innerHeight - 56)),
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {ANNOTATION_COLORS.map((color) => (
            <button
              type="button"
              key={color}
              className="tiddly-pdf-swatch"
              data-color={color}
              aria-label={`Highlight ${color}`}
              onClick={() => {
                onCreate(pending, color, "highlight");
                setPending(null);
                window.getSelection()?.removeAllRanges();
              }}
            />
          ))}
          {(canQuote ? (["comment", "quote"] as const) : (["comment"] as const)).map((mode) => (
            <Button
              key={mode}
              variant="ghost"
              onClick={() => {
                onCreate(pending, ANNOTATION_COLORS[0], mode);
                setPending(null);
                window.getSelection()?.removeAllRanges();
              }}
            >
              {mode === "quote" ? "Quote into note" : "Comment"}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
};

/** Index of the selected hit among the hits on page `n`, or -1 if it is on another page. */
const currentHitOn = (search: { matches: Match[]; at: number } | null, n: number): number => {
  const selected = search?.matches[search.at];
  if (!search || !selected || selected.page !== n) return -1;
  return search.matches.slice(0, search.at).filter((m) => m.page === n).length;
};

type PdfPageProps = {
  pdfjs: PdfJsLib;
  doc: PDFDocumentProxy;
  n: number;
  zoom: number;
  base: PageSize;
  root: React.RefObject<HTMLDivElement>;
  annotations: Annotation[];
  onOpenAnnotation: (title: string) => void;
  flash?: string;
  /** Set in region mode: a drag on the page reports a box instead of selecting text. */
  onRegion?: (n: number, rect: NormRect, pageEl: HTMLElement | null) => void;
  /** Active search: its hits are marked in the page's text layer. */
  query: string;
  /** Which hit on this page is the selected one (-1: none here). */
  currentHit: number;
};

/** One page: a placeholder sized from page 1 until it scrolls near view, then a canvas + text layer. */
const PdfPage = ({
  pdfjs,
  doc,
  n,
  zoom,
  base,
  root,
  annotations,
  onOpenAnnotation,
  flash,
  onRegion,
  query,
  currentHit,
}: PdfPageProps) => {
  const [textReady, setTextReady] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState<PageSize>({ width: base.width * zoom, height: base.height * zoom });

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return setVisible(true);
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: root.current,
      rootMargin: RENDER_MARGIN,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    if (!visible) {
      el.replaceChildren();
      // Keep this page's own aspect ratio (known once rendered) at the new zoom.
      setSize((s) => ({ width: base.width * zoom, height: (s.height / s.width) * base.width * zoom }));
      return;
    }
    let cancelled = false;
    let cancelRender: (() => void) | undefined;
    (async () => {
      const page = await doc.getPage(n);
      // Annotations this app wrote into the file are drawn from their tiddlers instead.
      await hideWrittenAnnotations(page, doc.annotationStorage);
      if (cancelled) return;
      const viewport = page.getViewport({ scale: zoom });
      const ratio = window.devicePixelRatio || 1;
      const canvas = document.createElement("canvas");
      canvas.className = "tiddly-pdf-canvas";
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      const textLayer = document.createElement("div");
      textLayer.className = "textLayer";
      const task = page.render({
        canvas,
        canvasContext: canvas.getContext("2d") as CanvasRenderingContext2D,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE,
      });
      cancelRender = () => task.cancel();
      setSize({ width: viewport.width, height: viewport.height });
      ref.current?.style.setProperty("--scale-factor", String(zoom));
      ref.current?.style.setProperty("--total-scale-factor", String(zoom));
      el.replaceChildren(canvas, textLayer);
      await task.promise;
      if (cancelled) return;
      await new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: textLayer,
        viewport,
      }).render();
      if (!cancelled) setTextReady((v) => v + 1);
    })().catch((e: unknown) => {
      if ((e as { name?: string })?.name !== "RenderingCancelledException") console.warn("tiddly-pdf: page", n, e);
    });
    return () => {
      cancelled = true;
      cancelRender?.();
    };
  }, [visible, zoom, doc, n, pdfjs, base]);

  // Mark search hits in this page's text layer whenever it renders or the search changes.
  useEffect(() => {
    if (!textReady) return;
    const spans = Array.from(
      surfaceRef.current?.querySelectorAll<HTMLElement>(".textLayer span:not(.markedContent)") ?? [],
    );
    markHits(spans, query, currentHit);
  }, [query, currentHit, textReady]);

  return (
    <div
      ref={ref}
      data-page={n}
      className="tiddly-pdf-page"
      style={{ width: size.width, height: size.height }}
      aria-label={`Page ${n}`}
      onClick={(e) => {
        // Highlights ignore the pointer so text under them stays selectable; hit-test clicks here.
        if (!window.getSelection()?.isCollapsed) return;
        const box = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - box.left) / box.width;
        const y = (e.clientY - box.top) / box.height;
        const hit = annotations.find((a) =>
          a.rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h),
        );
        if (hit) onOpenAnnotation(hit.title);
      }}
    >
      <div ref={surfaceRef} className="tiddly-pdf-surface" />
      <HighlightLayer annotations={annotations} onOpen={onOpenAnnotation} flash={flash} />
      {onRegion && <RegionCapture onRegion={(rect) => onRegion(n, rect, ref.current)} />}
    </div>
  );
};
