/**
 * Runs inside each web page, built on its own to one script. It changes nothing in the page's own
 * elements, since a page that renders itself again would lose or trip over such changes.
 */
import { type FromPage, MAX_MESSAGE_BYTES, type PageMode, type ToPage } from "./messages";
import { type PageRef, parseRef, trimHalves, withoutUser } from "./page-ref";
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
  .box{position:absolute;border:2px solid #ea580c;background:rgb(251 146 60/.15);box-sizing:border-box}`;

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
  let finding = 0;
  let sentUrl = "";
  let layer: ShadowRoot | null = null;

  const { highlights } = CSS as unknown as { highlights?: Highlights };
  const encoded = (message: object) => JSON.stringify({ ...message, url: location.href });
  const send = (message: Sent<FromPage>) => post(encoded(message));
  /** The words go once: the pane makes `text` from `blocks`. */
  const sendSelection = (place: Place | null) => {
    const text = encoded({ type: "selection", place: place?.blocks ? { ...place, text: undefined } : place });
    // A message over the limit is dropped, and the pane would go on offering the selection before this one.
    const isDropped = new TextEncoder().encode(text).length > MAX_MESSAGE_BYTES;
    post(isDropped ? encoded({ type: "selection", place: null }) : text);
  };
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

  /** The addresses an element names, loaded or not, each with a selector for the element by that attribute. */
  const named = (element: Element) => {
    const by = (node: Element, attribute: string, wrap = (own: string) => own) => {
      const value = node.getAttribute(attribute);
      if (!value) return [];
      const selector = wrap(`${node.localName}[${attribute}="${CSS.escape(value)}"]`);
      // In a `srcset`, each address is followed by nothing, a comma, or a size and then a comma.
      const values =
        attribute === "srcset"
          ? Array.from(value.matchAll(/[\s,]*(\S*[^\s,])(?:\s+[^,]*)?/g), (match) => match[1])
          : [value];
      return values.map((one) => ({ address: absolute(one), selector }));
    };
    if (element.localName === "a") return by(element, "href");
    const sources = [...(element.parentElement?.localName === "picture" ? element.parentElement : element).children];
    return [
      ...by(element, "src"),
      ...by(element, "srcset"),
      ...sources
        .filter((child) => child.localName === "source")
        .flatMap((source) =>
          element.localName === "img"
            ? by(source, "srcset", (own) => `picture:has(>${own})>img`)
            : by(source, "src", (own) => `${element.localName}:has(>${own})`),
        ),
    ];
  };

  /** Elements that show the asset at `src`, each with its selector. */
  const assetElements = (src: string) => {
    // References carry no user name or password, but the page's addresses can.
    const wanted = withoutUser(src);
    return [...document.querySelectorAll<HTMLElement>("img,video,audio,a[href]")].flatMap((element) => {
      const names = named(element);
      let found = names.find(({ address }) => withoutUser(address) === wanted);
      if (!found && withoutUser((element as HTMLImageElement).currentSrc ?? "") === wanted) found = names[0];
      return found ? [{ element, selector: found.selector }] : [];
    });
  };

  const highlight = (name: string, ranges: Range[]) => {
    const { Highlight } = window as unknown as { Highlight?: new (...ranges: Range[]) => unknown };
    if (!highlights || !Highlight) return;
    if (ranges.length > 0) highlights.set(name, new Highlight(...ranges));
    else highlights.delete(name);
  };

  /** The marked ranges, each with its words. Null when a quote is not on the page. */
  let marks: [Range, string][] | null = null;
  const showMarks = () => {
    const places = refs.map(parseRef).filter((ref) => ref !== null);
    const quotes = places.filter((ref) => ref.quote && !ref.asset);
    const ranges = quotes.flatMap((ref) => locate(page(), ref) ?? []);
    marks = ranges.length === quotes.length ? ranges.map((range) => [range, String(range)]) : null;
    highlight(MARK, ranges);
    showOutlines(places);
  };

  const showOutlines = (places: PageRef[]) => {
    const outlines = places
      .flatMap(({ asset }) => (asset ? assetElements(asset) : []))
      .map(({ selector }) => `${selector}{outline:3px solid #facc15!important;outline-offset:2px}`);
    styleMarks([...new Set(outlines)].join(""));
  };

  const goTo = (href: string) => {
    const ref = parseRef(href);
    clearTimeout(finding);
    highlight(FOUND, []);
    if (!ref || !(ref.quote || ref.asset)) return;
    let tries = 0;
    const look = () => {
      index = null;
      const range = ref.asset ? null : locate(page(), ref);
      const target = ref.asset ? assetElements(ref.asset)[0]?.element : range?.startContainer.parentElement;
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
    // A menu that opened since changes what the page shows, without a change to its elements.
    index = null;
    return describeRange(page(), selection.getRangeAt(0));
  };

  /** The element that lays out a line, past its inline elements. */
  const blockOf = (node: Node) => {
    let element = node.parentElement!;
    while (element.parentElement && getComputedStyle(element).display === "inline") element = element.parentElement;
    return element;
  };

  /** The text of the lines that start level with a box on the screen and lie in it from side to side. */
  const placeIn = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }): Place | null => {
    index = null;
    const { text, range } = page();
    const isAcross = (rect: DOMRect) => {
      const overlap = Math.min(rect.right, x + width) - Math.max(rect.left, x);
      return overlap > 0 && overlap >= Math.min(rect.width, width) / 2;
    };
    // A reference takes all the text between its ends, so another column has to end the run of lines.
    let run: [number, number] | null = null;
    let longest: [number, number] | null = null;
    let start = 0;
    for (const line of text.split("\n")) {
      if (line) {
        const first = range(start, start + 1);
        const { top, height: tall } = first.getBoundingClientRect();
        if (tall > 0 && top >= y - 1 && top < y + height) {
          if (isAcross(range(start, start + line.length).getBoundingClientRect())) {
            run = [run?.[0] ?? start, start + line.length];
            if (!longest || run[1] - run[0] > longest[1] - longest[0]) longest = run;
          } else {
            // A short line of the same column is beside the box, but its block is not. Text kept off the
            // screen or in a hairline box for screen readers is no column.
            const block = blockOf(first.startContainer).getBoundingClientRect();
            if (block.width > 1 && block.right > 0 && block.left < innerWidth && !isAcross(block)) run = null;
          }
        }
      }
      start += line.length + 1;
    }
    return longest && describeRange(page(), range(...longest));
  };

  /** The part of the page that a picture of the screen holds. A pinch zoom shows, and pictures, less. */
  const shown = () => {
    const view = window.visualViewport;
    // Unzoomed, `innerWidth` also counts a scrollbar, which is in the picture. It counts much more on a
    // phone whose page is wider than its screen.
    if (!view || (view.scale === 1 && innerWidth - view.width < 30))
      return { left: 0, top: 0, width: innerWidth, height: innerHeight };
    return { left: view.offsetLeft, top: view.offsetTop, width: view.width, height: view.height };
  };

  /** The box as the picture holds it, from its top left. */
  const onScreen = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => {
    const view = shown();
    return { x: x - view.left, y: y - view.top, width, height, viewWidth: view.width };
  };

  /** The address of the picture or video in the middle of a box, for a reference to a box with no text. */
  const assetIn = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => {
    const media = document
      .elementsFromPoint(x + width / 2, y + height / 2)
      .find((element) => element.matches("img,video")) as HTMLImageElement | undefined;
    if (!media) return;
    // Its own address comes first: a lazy picture that is not loaded yet shows no other one. An address that
    // does not lead back to it is left out, so the reference names the page only.
    const [own, ...others] = [absolute(media.getAttribute("src")), ...named(media).map(({ address }) => address)];
    return [own, media.currentSrc, ...others].find(
      (url) => /^https?:/.test(url) && assetElements(url).some(({ element }) => element === media),
    );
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
      const view = shown();
      // A finger can leave what the picture holds, so the box stops at its edges.
      const x = Math.max(view.left, Math.min(start.clientX, event.clientX));
      const y = Math.max(view.top, Math.min(start.clientY, event.clientY));
      const right = Math.min(view.left + view.width, Math.max(start.clientX, event.clientX));
      const bottom = Math.min(view.top + view.height, Math.max(start.clientY, event.clientY));
      return { x, y, width: right - x, height: bottom - y };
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
      const found = placeIn(rect);
      // The pane takes the reference from a clip, not the words, which could make the message too long.
      const place = found && { text: "", quote: found.quote };
      const asset = place ? undefined : assetIn(rect);
      // The picture is taken of the screen, so the box has to be gone from it first.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => send({ type: "clip", rect: onScreen(rect), place, asset })),
      );
    });
    layerRoot().replaceChildren(cover);
  };

  const setMode = (next: PageMode) => {
    mode = next;
    if (mode === "clip") startClip();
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
    const label = (media?.alt || media?.title || link?.textContent || "").replace(/\s+/g, " ").trim();
    const name = trimHalves(label.slice(0, 200));
    setMode("read");
    send({ type: "asset", asset: { src, name, kind } });
  };

  const isOwn = (node: Node) => (node as Partial<Element>).hasAttribute?.(OWN_ATTRIBUTE) ?? false;
  const announce = () => {
    if (location.href === sentUrl) return;
    sentUrl = location.href;
    index = null;
    // The pane starts over, so a tool that is on has to go off here too.
    if (mode !== "read") {
      sheet.disabled = false;
      setMode("read");
    }
    send({ type: "ready" });
    sendSelection(selected());
  };

  const begin = () => {
    styleMarks();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    let redrawing = 0;
    let wait = WAIT_MS * 2;
    const redraw = () => {
      redrawing = 0;
      // A range follows its text, so a change elsewhere leaves it as it is.
      if (marks?.every(([range, words]) => String(range) === words)) {
        showOutlines(refs.map(parseRef).filter((ref) => ref !== null));
        return;
      }
      const from = performance.now();
      showMarks();
      // Reading a very long page takes a while, so it is done less often.
      wait = Math.max(WAIT_MS * 2, (performance.now() - from) * 10);
    };
    new MutationObserver((changes) => {
      if (changes.every(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].every(isOwn))) return;
      index = null;
      redrawing ||= window.setTimeout(redraw, wait);
    }).observe(document.documentElement, { childList: true, characterData: true, subtree: true });
    document.addEventListener(
      "selectionchange",
      debounce(() => sendSelection(selected()), WAIT_MS),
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
