/**
 * Runs inside each web page, built on its own to one script. It changes nothing in the page's own
 * elements, since a page that renders itself again would lose or trip over such changes.
 */
import type { FromPage, PageMode, ToPage } from "./messages";
import { parseRef } from "./page-ref";
import { describeRange, indexPage, locate, OWN_ATTRIBUTE, type PageIndex, type Place } from "./page-text";

type Sent<T> = T extends unknown ? Omit<T, "url"> : never;
type Highlights = { set(name: string, highlight: unknown): void; delete(name: string): void };

const MARK = "tiddly-quote";
const FOUND = "tiddly-found";
const WAIT_MS = 200;
/** How often to look for a place on a page that is still filling up. */
const FIND_TRIES = 12;
const FIND_MS = 500;
const MIN_CLIP = 8;

const MARK_CSS = `::highlight(${MARK}){background:#fde047;color:#1c1917}::highlight(${FOUND}){background:#fb923c;color:#1c1917}`;
const LAYER_CSS = `
  :host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none}
  .clip{position:absolute;inset:0;pointer-events:auto;touch-action:none;cursor:crosshair;background:rgb(0 0 0/.12)}
  .box{position:absolute;border:2px solid #ea580c;background:rgb(251 146 60/.15);box-sizing:border-box}
  button{all:unset;position:absolute;pointer-events:auto;cursor:pointer;
    box-sizing:border-box;min-width:28px;padding:1px 5px;border-radius:4px;background:#1c1917;color:#fafaf9;
    font:11px/16px ui-monospace,monospace;text-align:right;opacity:.75}
  button:hover,button:focus-visible{opacity:1;background:#ea580c}
  @media (pointer:coarse){button{min-width:36px;padding:7px 6px}}`;

const debounce = (run: () => void, ms: number) => {
  let timer = 0;
  return () => {
    clearTimeout(timer);
    timer = window.setTimeout(run, ms);
  };
};

export const startPageScript = (post: (text: string) => void): ((message: ToPage) => void) => {
  let mode: PageMode = "read";
  let refs: string[] = [];
  let index: PageIndex | null = null;
  let anchorLine = 0;
  let finding = 0;
  let sentUrl = "";
  let layer: ShadowRoot | null = null;

  const { highlights } = CSS as unknown as { highlights?: Highlights };
  const send = (message: Sent<FromPage>) => post(JSON.stringify({ ...message, url: location.href }));
  const page = () => (index ??= indexPage(document.body));

  const sheet = new CSSStyleSheet();
  const styleMarks = (extra = "") => sheet.replaceSync(MARK_CSS + extra);

  const layerRoot = () => {
    if (layer?.host.isConnected) return layer;
    const host = document.createElement("div");
    host.setAttribute(OWN_ATTRIBUTE, "");
    layer = host.attachShadow({ mode: "closed" });
    const styles = new CSSStyleSheet();
    styles.replaceSync(LAYER_CSS);
    layer.adoptedStyleSheets = [styles];
    document.documentElement.append(host);
    return layer;
  };

  const absolute = (value: string | null) => {
    try {
      return value ? new URL(value, document.baseURI).href : "";
    } catch {
      return "";
    }
  };

  /** Elements that show the asset at `src`, as a selector on their own attribute. */
  const assetElements = (src: string) =>
    [...document.querySelectorAll<HTMLElement>("img[src],video[src],audio[src],a[href]")].filter(
      (element) =>
        absolute(element.getAttribute(element.tagName === "A" ? "href" : "src")) === src ||
        (element as HTMLImageElement).currentSrc === src,
    );

  const highlight = (name: string, ranges: Range[]) => {
    const { Highlight } = window as unknown as { Highlight?: new (...ranges: Range[]) => unknown };
    if (!highlights || !Highlight) return;
    if (ranges.length > 0) highlights.set(name, new Highlight(...ranges));
    else highlights.delete(name);
  };

  const showMarks = () => {
    const places = refs.map(parseRef).filter((ref) => ref !== null);
    highlight(
      MARK,
      places.flatMap((ref) => (ref.asset ? [] : (locate(page(), ref) ?? []))),
    );
    const outlines = places
      .flatMap(({ asset }) => (asset ? assetElements(asset) : []))
      .map((element) => {
        const name = element.tagName === "A" ? "href" : "src";
        const value = CSS.escape(element.getAttribute(name) ?? "");
        return `${element.tagName}[${name}="${value}"]{outline:3px solid #facc15!important;outline-offset:2px}`;
      });
    styleMarks([...new Set(outlines)].join(""));
  };

  const goTo = (href: string) => {
    const ref = parseRef(href);
    clearTimeout(finding);
    highlight(FOUND, []);
    if (!ref || !(ref.quote || ref.lines || ref.asset)) return;
    let tries = 0;
    const look = () => {
      index = null;
      const range = ref.asset ? null : locate(page(), ref);
      const target = ref.asset ? assetElements(ref.asset)[0] : range?.startContainer.parentElement;
      if (target) {
        target.scrollIntoView({ block: "center" });
        if (range) highlight(FOUND, [range]);
      } else if (++tries < FIND_TRIES) finding = window.setTimeout(look, FIND_MS);
      else send({ type: "missing" });
    };
    look();
  };

  const selected = (): Place | null => {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    return describeRange(page(), selection.getRangeAt(0));
  };

  const selectLines = (from: number, to: number) => {
    const [first, last] = [page().line(Math.min(from, to)), page().line(Math.max(from, to))];
    if (!first || !last) return;
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(page().range(first[0], last[1]));
  };

  const linesIn = (top: number, bottom: number) => {
    const found: { number: number; box: DOMRect }[] = [];
    for (let number = 1; ; number++) {
      const line = page().line(number);
      if (!line) return found;
      if (line[0] === line[1]) continue;
      const box = page()
        .range(line[0], line[0] + 1)
        .getBoundingClientRect();
      if (box.height > 0 && box.bottom > top && box.top < bottom) found.push({ number, box });
    }
  };

  const drawLines = () => {
    if (mode !== "lines") return;
    const buttons = linesIn(0, innerHeight).map(({ number, box }) => {
      const button = document.createElement("button");
      button.textContent = String(number);
      button.setAttribute("aria-label", `Line ${number}`);
      button.style.top = `${box.top}px`;
      button.style.left = `${Math.max(2, box.left - 44)}px`;
      // Keeps the selection until the click replaces it.
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", (event) => {
        const extends_ = anchorLine > 0 && (event.shiftKey || (event as PointerEvent).pointerType === "touch");
        if (!extends_ || number === anchorLine) anchorLine = number;
        selectLines(anchorLine, number);
      });
      return button;
    });
    layerRoot().replaceChildren(...buttons);
  };

  const startClip = () => {
    // Marks would be in the picture. They come back with the pane's next mode, after it took the picture.
    sheet.disabled = true;
    const cover = document.createElement("div");
    cover.className = "clip";
    const box = document.createElement("div");
    box.className = "box";
    let from: PointerEvent | null = null;
    const rectTo = (event: PointerEvent) => {
      const start = from as PointerEvent;
      const [x, y] = [Math.min(start.clientX, event.clientX), Math.min(start.clientY, event.clientY)];
      const right = Math.min(innerWidth, Math.max(start.clientX, event.clientX));
      const bottom = Math.min(innerHeight, Math.max(start.clientY, event.clientY));
      return { x: Math.max(0, x), y: Math.max(0, y), width: right - Math.max(0, x), height: bottom - Math.max(0, y) };
    };
    cover.addEventListener("pointerdown", (event) => {
      from = event;
      cover.setPointerCapture?.(event.pointerId);
      cover.append(box);
    });
    cover.addEventListener("pointermove", (event) => {
      if (!from) return;
      const { x, y, width, height } = rectTo(event);
      Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    });
    cover.addEventListener("pointercancel", () => {
      from = null;
      box.remove();
    });
    cover.addEventListener("pointerup", (event) => {
      if (!from) return;
      const rect = rectTo(event);
      from = null;
      box.remove();
      if (rect.width < MIN_CLIP || rect.height < MIN_CLIP) return;
      setMode("read");
      const lines = linesIn(rect.y, rect.y + rect.height).filter(
        ({ box: at }) => at.left < rect.x + rect.width && at.top >= rect.y - 1,
      );
      const [first, last] = [lines[0], lines[lines.length - 1]].map((line) => line && page().line(line.number));
      const place = first && last ? describeRange(page(), page().range(first[0], last[1])) : null;
      // The picture is taken of the screen, so the box has to be gone from it first.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => send({ type: "clip", rect: { ...rect, viewWidth: innerWidth }, place })),
      );
    });
    layerRoot().replaceChildren(cover);
  };

  const setMode = (next: PageMode) => {
    mode = next;
    anchorLine = 0;
    if (mode === "lines") drawLines();
    else if (mode === "clip") startClip();
    else layer?.replaceChildren();
  };

  const pick = (event: MouseEvent) => {
    if (mode !== "pick") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const at = document.elementsFromPoint(event.clientX, event.clientY);
    const media = at.find((element) => element.matches("img,video,audio")) as HTMLImageElement | undefined;
    const link = at.map((element) => element.closest<HTMLAnchorElement>("a[href]")).find(Boolean);
    const src = media ? media.currentSrc || media.src : (link?.href ?? "");
    if (!/^https?:/.test(src)) return;
    const kind = media ? (media.tagName === "IMG" ? "image" : "media") : "link";
    const name = (media?.alt || media?.title || link?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200);
    setMode("read");
    send({ type: "asset", asset: { src, name, kind } });
  };

  const isOwn = (node: Node) => (node as Partial<Element>).hasAttribute?.(OWN_ATTRIBUTE) ?? false;
  const announce = () => {
    if (location.href === sentUrl) return;
    sentUrl = location.href;
    index = null;
    send({ type: "ready" });
  };

  const begin = () => {
    styleMarks();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const redraw = debounce(() => {
      showMarks();
      drawLines();
    }, WAIT_MS * 2);
    new MutationObserver((changes) => {
      if (changes.every(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].every(isOwn))) return;
      index = null;
      redraw();
    }).observe(document.documentElement, { childList: true, characterData: true, subtree: true });
    const drawSoon = debounce(drawLines, 30);
    addEventListener("scroll", drawSoon, { capture: true, passive: true });
    addEventListener("resize", drawSoon);
    document.addEventListener(
      "selectionchange",
      debounce(() => send({ type: "selection", place: selected() }), WAIT_MS),
    );
    document.addEventListener("click", pick, true);
    // A page that swaps its content itself changes its address without loading.
    setInterval(announce, 1000);
    addEventListener("pageshow", ({ persisted }) => {
      if (persisted) sentUrl = "";
      announce();
    });
    announce();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();

  return (message) => {
    if (message.type === "marks") {
      refs = message.refs;
      showMarks();
    }
    if (message.type === "goto") goTo(message.ref);
    if (message.type === "mode") {
      sheet.disabled = false;
      setMode(message.mode);
    }
  };
};
