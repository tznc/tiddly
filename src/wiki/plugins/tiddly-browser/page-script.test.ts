import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  document.body.innerHTML = `<p>one</p><p>two words</p><a href="/file.pdf"><img src="/cat.png" alt="Cat"></a>`;
  const { startPageScript } = await import("./page-script");
  send = startPageScript((text) => posts.push(JSON.parse(text)));
});
afterEach(() => {
  observers.splice(0).forEach((observer) => observer.disconnect());
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
