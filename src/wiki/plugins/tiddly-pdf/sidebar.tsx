import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { destToPage, flattenOutline, type OutlineEntry } from "./outline-core";

const THUMB_WIDTH = 110;

/** Outline and page thumbnails beside the pages; both jump the viewer to a page. */
export const PdfSidebar = ({
  doc,
  page,
  onGo,
}: {
  doc: PDFDocumentProxy;
  page: number;
  onGo: (n: number) => void;
}) => {
  const [tab, setTab] = useState<"outline" | "pages">("outline");
  const [outline, setOutline] = useState<OutlineEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    doc.getOutline().then((nodes) => {
      if (cancelled) return;
      const entries = flattenOutline(
        nodes as Parameters<typeof flattenOutline>[0],
      );
      setOutline(entries);
      if (entries.length === 0) setTab("pages");
    });
    return () => {
      cancelled = true;
    };
  }, [doc]);

  return (
    <nav className="tiddly-pdf-sidebar" aria-label="PDF contents">
      <Tabs className="border-b border-border">
        <TabsTrigger
          active={tab === "outline"}
          onClick={() => setTab("outline")}
        >
          Outline
        </TabsTrigger>
        <TabsTrigger active={tab === "pages"} onClick={() => setTab("pages")}>
          Pages
        </TabsTrigger>
      </Tabs>
      {tab === "outline" ? (
        <ul className="tiddly-pdf-outline">
          {outline?.length === 0 && (
            <li className="p-2 text-sm text-muted-foreground">
              This PDF has no outline.
            </li>
          )}
          {outline?.map((entry, i) => (
            <li
              key={`${i}-${entry.title}`}
              style={{ paddingLeft: 8 + entry.depth * 12 }}
            >
              <button
                type="button"
                className="tiddly-pdf-outline-item"
                onClick={async () => {
                  const n = await destToPage(doc, entry.dest);
                  if (n) onGo(n);
                }}
              >
                {entry.title}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Thumbnails doc={doc} page={page} onGo={onGo} />
      )}
    </nav>
  );
};

const Thumbnails = ({
  doc,
  page,
  onGo,
}: {
  doc: PDFDocumentProxy;
  page: number;
  onGo: (n: number) => void;
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={listRef} className="tiddly-pdf-thumbs">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <Thumb
          key={i + 1}
          doc={doc}
          n={i + 1}
          current={page === i + 1}
          onGo={onGo}
          root={listRef}
        />
      ))}
    </div>
  );
};

/** One thumbnail, rendered when scrolled near view. */
const Thumb = ({
  doc,
  n,
  current,
  onGo,
  root,
}: {
  doc: PDFDocumentProxy;
  n: number;
  current: boolean;
  onGo: (n: number) => void;
  root: React.RefObject<HTMLDivElement>;
}) => {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined")
      return setVisible(true);
    const io = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setVisible(true),
      {
        root: root.current,
        rootMargin: "200% 0px",
      },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (current) ref.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  useEffect(() => {
    const el = ref.current;
    if (!visible || !el) return;
    let task: { cancel(): void } | undefined;
    (async () => {
      const pdfPage = await doc.getPage(n);
      const base = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({
        scale: (THUMB_WIDTH * (window.devicePixelRatio || 1)) / base.width,
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const render = pdfPage.render({
        canvas,
        canvasContext: canvas.getContext("2d") as CanvasRenderingContext2D,
        viewport,
      });
      task = render;
      await render.promise;
      el.querySelector("canvas")?.remove();
      el.prepend(canvas);
    })().catch(() => {});
    return () => task?.cancel();
  }, [visible, doc, n]);

  return (
    <button
      ref={ref}
      type="button"
      className={`tiddly-pdf-thumb${current ? " is-current" : ""}`}
      aria-label={`Go to page ${n}`}
      aria-current={current ? "page" : undefined}
      onClick={() => onGo(n)}
    >
      <span>{n}</span>
    </button>
  );
};
