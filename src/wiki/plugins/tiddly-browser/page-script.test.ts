import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRef } from "./page-ref";

const posts: { type: string; [key: string]: unknown }[] = [];
const highlights = new Map<string, Range[]>();
let send: ReturnType<typeof import("./page-script")["startPageScript"]>;

const last = (type: string) => posts.filter((post) => post.type === type).pop();
const marked = (name: string) => (highlights.get(name) ?? []).map(String);

const observers: MutationObserver[] = [];
const collectObservers = () => {
  const Observer = MutationObserver;
  vi.stubGlobal(
    "MutationObserver",
    class extends Observer {
      constructor(callback: MutationCallback) {
        super(callback);
        observers.push(this);
      }
    },
  );
};

const stubWhatJsdomLacks = () => {
  vi.stubGlobal("CSS", { escape: (text: string) => text, highlights });
  vi.stubGlobal("Highlight", class extends Array<Range> {});
  vi.stubGlobal(
    "CSSStyleSheet",
    class {
      css = "";
      replaceSync(css: string) {
        this.css = css;
      }
    },
  );
  Object.assign(document, { adoptedStyleSheets: [] });
  Element.prototype.scrollIntoView = vi.fn();
};

beforeEach(async () => {
  vi.useFakeTimers();
  posts.length = 0;
  highlights.clear();
  stubWhatJsdomLacks();
  collectObservers();
  watchLayer();
  document.body.innerHTML = `<p>one</p><p>two words</p><a href="/file.pdf"><img src="/cat.png" alt="Cat"></a>`;
  const { startPageScript } = await import("./page-script");
  send = startPageScript((text) => posts.push(JSON.parse(text)));
});
afterEach(() => {
  observers.splice(0).forEach((observer) => observer.disconnect());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const url = () => location.href;
const select = (node: Node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
  vi.advanceTimersByTime(300);
};

it("says that it runs, and what is selected", () => {
  expect(last("ready")).toEqual({ type: "ready", url: url() });
  select(document.querySelectorAll("p")[1]);
  expect(last("selection")).toMatchObject({ place: { text: "two words" } });
});

it("reads the page as it is when text is selected", () => {
  const [first, second] = document.querySelectorAll("p");
  first.style.display = "none";
  select(second);
  first.style.display = "";
  select(first);
  expect(last("selection")).toMatchObject({ place: { text: "one" } });
});

it("marks the quotes it is given, and again after the page changes, without touching its elements", async () => {
  const before = document.body.innerHTML;
  send({ type: "marks", refs: [buildRef({ url: url(), quote: { start: "two words" } })] });
  expect(marked("tiddly-quote")).toEqual(["two words"]);
  expect(document.body.innerHTML).toBe(before);
  send({ type: "marks", refs: [buildRef({ url: url(), quote: { start: "late" } })] });
  expect(marked("tiddly-quote")).toEqual([]);
  document.body.append(Object.assign(document.createElement("p"), { textContent: "late" }));
  await vi.advanceTimersByTimeAsync(500);
  expect(marked("tiddly-quote")).toEqual(["late"]);
});

const addParagraph = (textContent: string) => {
  const paragraph = Object.assign(document.createElement("p"), { textContent });
  document.body.append(paragraph);
  return paragraph;
};
const tick = async (counter: Element, times: number, everyMs: number) => {
  for (let i = 0; i < times; i++) {
    counter.textContent = `${i}`;
    await vi.advanceTimersByTimeAsync(everyMs);
  }
};

it("marks late text on a page that never stops changing", async () => {
  const counter = addParagraph("0");
  send({ type: "marks", refs: [buildRef({ url: url(), quote: { start: "late" } })] });
  await tick(counter, 3, 300);
  addParagraph("late");
  await tick(counter, 5, 300);
  expect(marked("tiddly-quote")).toEqual(["late"]);
});

it("reads the page again for its marks only when one is missing or changed", async () => {
  const counter = addParagraph("0");
  const quoted = document.querySelectorAll("p")[1];
  const styled = vi.spyOn(window, "getComputedStyle");
  send({ type: "marks", refs: [buildRef({ url: url(), quote: { start: "two words" } })] });
  styled.mockClear();
  await tick(counter, 5, 600);
  expect(styled).not.toHaveBeenCalled();
  quoted.replaceWith(Object.assign(document.createElement("p"), { textContent: "now two words" }));
  await vi.advanceTimersByTimeAsync(1000);
  expect(styled).toHaveBeenCalled();
  expect(marked("tiddly-quote")).toEqual(["two words"]);
});

it("goes to a place that shows up late, and says when it never does", async () => {
  send({ type: "goto", ref: buildRef({ url: url(), quote: { start: "late" } }) });
  document.body.append(Object.assign(document.createElement("p"), { textContent: "late" }));
  await vi.advanceTimersByTimeAsync(600);
  expect(marked("tiddly-found")).toEqual(["late"]);
  send({ type: "goto", ref: buildRef({ url: url(), quote: { start: "never" } }) });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(last("missing")).toBeTruthy();
});

it("picks the image under a click, and does not follow its link", () => {
  const image = document.querySelector("img")!;
  document.elementsFromPoint = () => [image, image.parentElement!];
  send({ type: "mode", mode: "pick" });
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  image.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  expect(last("asset")).toMatchObject({ asset: { src: new URL("/cat.png", url()).href, name: "Cat", kind: "image" } });
  const next = new MouseEvent("click", { bubbles: true, cancelable: true });
  document.querySelector("p")!.dispatchEvent(next);
  expect(next.defaultPrevented).toBe(false);
});

it("does not cut a long image name through the middle of an emoji", () => {
  const image = document.querySelector("img")!;
  image.alt = `${"a".repeat(199)}😀`;
  document.elementsFromPoint = () => [image];
  send({ type: "mode", mode: "pick" });
  image.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(last("asset")).toMatchObject({ asset: { name: "a".repeat(199) } });
});

it("finds an image whose address holds a user name and password", () => {
  const image = document.querySelector("img")!;
  image.src = "http://sam:test-password@cdn.test/dog.png";
  const refFromAnOlderVersion = (asset: string) => `${url()}#:~:asset=${encodeURIComponent(asset)}`;
  for (const asset of [image.src, "http://cdn.test/dog.png"]) {
    vi.mocked(image.scrollIntoView).mockClear();
    send({ type: "goto", ref: refFromAnOlderVersion(asset) });
    expect(image.scrollIntoView).toHaveBeenCalled();
  }
});

it("keeps its marks out of a clip until the picture is taken", () => {
  const marksAreOff = () => (document.adoptedStyleSheets.at(-1) as CSSStyleSheet).disabled === true;
  send({ type: "mode", mode: "clip" });
  send({ type: "marks", refs: [] });
  expect(marksAreOff()).toBe(true);
  send({ type: "mode", mode: "read" });
  expect(marksAreOff()).toBe(false);
});

it("leaves the tool that was on, and says what is selected, when the page changes its own address", () => {
  select(document.querySelectorAll("p")[1]);
  send({ type: "mode", mode: "pick" });
  send({ type: "mode", mode: "clip" });
  posts.length = 0;
  history.replaceState(null, "", "/moved");
  vi.advanceTimersByTime(1000);
  expect((document.adoptedStyleSheets.at(-1) as CSSStyleSheet).disabled).toBe(false);
  expect(posts.map((post) => post.type)).toEqual(["ready", "selection"]);
  expect(last("selection")).toMatchObject({ place: { text: "two words" } });
});

let layer: ShadowRoot | undefined;
const watchLayer = () => {
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
    return (layer = attach.call(this, init));
  });
};
const oneRect = () => ({ top: 500, left: 0, right: 100, width: 100, height: 10 }) as DOMRect;
const clip = async (
  from: [number, number],
  to: [number, number],
  rects = oneRect as Range["getBoundingClientRect"],
) => {
  Range.prototype.getBoundingClientRect = rects;
  send({ type: "mode", mode: "clip" });
  const at = (type: string, [clientX, clientY]: [number, number]) =>
    layer!.querySelector(".clip")!.dispatchEvent(new MouseEvent(type, { clientX, clientY }));
  at("pointerdown", from);
  at("pointerup", to);
  await vi.advanceTimersByTimeAsync(100);
  return last("clip");
};

const zoomed = { scale: 2, width: 512, height: 384, offsetLeft: 100, offsetTop: 50 };
const drawn = { x: 150, y: 80, width: 100, height: 100, viewWidth: 1024 };
it.each([
  ["as drawn", undefined, [250, 180], drawn],
  ["from what a pinch zoom shows", zoomed, [250, 180], { ...drawn, x: 50, y: 30, viewWidth: 512 }],
  ["up to the top and left of a zoom", zoomed, [40, -30], { x: 0, y: 0, width: 50, height: 30, viewWidth: 512 }],
  ["up to the bottom and right of a zoom", zoomed, [700, 500], { x: 50, y: 30, width: 462, height: 354 }],
  [
    "with the scrollbar, which is in the picture",
    { scale: 1, width: 1009, height: 753, offsetLeft: 0, offsetTop: 0 },
    [1024, 768],
    { ...drawn, width: 874, height: 688 },
  ],
] as const)("measures a clip %s", async (_, view, [x, y], rect) => {
  document.elementsFromPoint = () => [];
  vi.stubGlobal("visualViewport", view);
  expect(await clip([150, 80], [x, y])).toMatchObject({ rect });
});

it("names the picture under a box that holds no text", async () => {
  const image = document.querySelector("img")!;
  document.elementsFromPoint = () => [image];
  expect(await clip([0, 0], [100, 100])).toMatchObject({ place: null, asset: new URL("/cat.png", url()).href });
  expect(await clip([0, 450], [100, 550])).not.toHaveProperty("asset");
});

const shows = (image: Element, address: string) =>
  Object.defineProperty(image, "currentSrc", { configurable: true, value: address });

it("gives a clip of a lazy, responsive picture a place that the unloaded page still has", async () => {
  const image = document.querySelector("img")!;
  document.elementsFromPoint = () => [image];
  shows(image, new URL("/cat-big.png", url()).href);
  const { asset } = (await clip([0, 0], [100, 100]))!;
  shows(image, "");
  send({ type: "goto", ref: buildRef({ url: url(), asset: asset as string }) });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(image.scrollIntoView).toHaveBeenCalled();
  expect(last("missing")).toBeUndefined();
});

it("names what a picture with a placeholder address shows", async () => {
  const image = document.querySelector("img")!;
  document.elementsFromPoint = () => [image];
  image.setAttribute("src", "data:image/gif;base64,R0lGOD");
  shows(image, new URL("/cat-big.png", url()).href);
  expect(await clip([0, 0], [100, 100])).toMatchObject({ asset: new URL("/cat-big.png", url()).href });
});

it.each([
  ["a video with sources", `<video><source src="/a.webm"><source src="/a.mp4"></video>`, "video", "/a.webm"],
  ["an image with a srcset only", `<img srcset="/s.png 1x, /l.png 2x">`, "img", "/s.png"],
  ["an image in a picture", `<picture><source srcset="/p.webp"><img></picture>`, "img", "/p.webp"],
])("names %s that has not loaded, and finds and marks it again", async (_, html, tag, path) => {
  document.body.innerHTML = html;
  const media = document.querySelector(tag)!;
  document.elementsFromPoint = () => [media];
  const { asset } = (await clip([0, 0], [100, 100]))!;
  expect(asset).toBe(new URL(path, url()).href);
  const ref = buildRef({ url: url(), asset: asset as string });
  send({ type: "goto", ref });
  expect(media.scrollIntoView).toHaveBeenCalled();
  send({ type: "marks", refs: [ref] });
  const { css } = document.adoptedStyleSheets.at(-1) as unknown as { css: string };
  const selector = css
    .split("\n")
    .at(-1)!
    .match(/([^}]+)\{outline:/)![1];
  expect([...document.querySelectorAll(selector)]).toEqual([media]);
});

it("names no asset for a video that could not be found again", async () => {
  document.body.innerHTML = `<video data-src="/later.mp4" src="blob:https://example.com/1"></video>`;
  document.elementsFromPoint = () => [document.querySelector("video")!];
  expect(await clip([0, 0], [100, 100])).not.toHaveProperty("asset");
});

const sentBytes = () => new TextEncoder().encode(JSON.stringify(posts.at(-1))).length;
const selectCode = (code: string) => {
  document.body.innerHTML = "<pre></pre>";
  document.querySelector("pre")!.textContent = code;
  select(document.querySelector("pre")!);
  return last("selection")!;
};

it("sends the words of a long code selection once, so it stays under the limit", () => {
  const code = "x = 1\n".repeat(30_000).trim();
  const { place } = selectCode(code);
  expect(place).toMatchObject({ blocks: [{ text: code, isCode: true }] });
  expect(place).not.toHaveProperty("text");
  expect(sentBytes()).toBeLessThan(256 * 1024);
});

it("says that nothing is selected when the selection is too long to send, counted in bytes", () => {
  expect(selectCode("short")).toMatchObject({ place: { quote: { start: "short" } } });
  expect(selectCode("€€€€ ".repeat(30_000))).toMatchObject({ place: null });
});

it("sends a clip of a long passage with its quote and without the words", async () => {
  document.body.innerHTML = `<pre>${"y".repeat(300_000)}</pre>`;
  document.elementsFromPoint = () => [];
  const { place } = (await clip([0, 450], [100, 550]))!;
  expect(place).toMatchObject({ quote: { start: expect.stringContaining("y") } });
  expect(sentBytes()).toBeLessThan(256 * 1024);
});

/** jsdom has no layout: an element's `data-box` (left, top, width) stands for it and for the text in it. */
describe("a clip of a page laid out in columns", () => {
  const boxOf = (element: Element | null) => {
    const [left, top, width] = element?.getAttribute("data-box")?.split(" ").map(Number) ?? [0, 0, 0];
    return { left, top, width, right: left + width, height: width && 20 } as DOMRect;
  };
  const clipPage = async (html: string, from: [number, number], to: [number, number]) => {
    document.body.innerHTML = html;
    document.elementsFromPoint = () => [];
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return boxOf(this.closest("[data-box]"));
    });
    const { place } = (await clip(from, to, function (this: Range) {
      return boxOf(this.startContainer.parentElement!.closest("[data-box]"));
    }))!;
    return (place as { quote: object } | null)?.quote;
  };
  const line = (text: string, left: number, top: number, width: number) =>
    `<p data-box="${left} ${top} ${width}">${text}</p>`;
  const columns = ["left", "middle", "right"]
    .map((name, column) => [0, 1].map((row) => line(`${name} ${row}`, column * 300, 100 + row * 40, 280)).join(""))
    .join("");

  it.each([
    ["the middle column", [320, 90], [560, 200], { start: "middle 0", end: "middle 1" }],
    ["the right column", [620, 90], [860, 200], { start: "right 0", end: "right 1" }],
    ["all columns", [0, 90], [900, 200], { start: "left 0", end: "right 1" }],
  ] as const)("takes a clip of %s without the columns beside it", async (_, from, to, quote) => {
    expect(await clipPage(columns, [...from], [...to])).toEqual(quote);
  });

  it("takes a clip from the middle of a wide paragraph, past a short line of the same column", async () => {
    const narrow = `<h3 data-box="0 140 800"><span style="display:inline" data-box="0 140 60">Short</span></h3>`;
    const html = line("first wide", 0, 100, 800) + narrow + line("second wide", 0, 180, 800);
    expect(await clipPage(html, [400, 90], [600, 220])).toEqual({ start: "first wide", end: "second wide" });
  });

  it("takes the column of a clip that also holds the end of a title above the columns", async () => {
    const html = line("The title", 0, 60, 900) + columns;
    expect(await clipPage(html, [620, 50], [860, 200])).toEqual({ start: "right 0", end: "right 1" });
  });
});
