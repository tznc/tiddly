import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserEvent } from "../../../lib/api";
import type { FakeTiddler } from "../tiddly-canvas/test-wiki";
import { BROWSER_STATE_TITLE, openBrowser, readBrowser } from "./browser-state";
import type { ToPage } from "./messages";
import { BrowserPane } from "./pane";
import { addClip, addToNote } from "./notes";
import { buildRef } from "./page-ref";
import { installWiki } from "./test-wiki";
import type { BrowserBridge } from "./use-native-view";

vi.mock("./crop", () => ({ cropPng: vi.fn(async (png: string) => `${png}-cut`) }));

const PAGE = "https://example.com/a";
const PLACE = { text: "two words", quote: { start: "two words" } };
const REF = buildRef({ url: PAGE, quote: PLACE.quote });

let store: Map<string, FakeTiddler>;
let emit: (event: BrowserEvent) => void;
const done = () => Promise.resolve();
const makeBridge = () => ({
  browser_open: vi.fn<BrowserBridge["browser_open"]>(done),
  browser_place: vi.fn<BrowserBridge["browser_place"]>(done),
  browser_go: vi.fn<BrowserBridge["browser_go"]>(done),
  browser_send: vi.fn<BrowserBridge["browser_send"]>(done),
  browser_snapshot: vi.fn<BrowserBridge["browser_snapshot"]>(async () => "shot"),
  browser_close: vi.fn<BrowserBridge["browser_close"]>(done),
  calendar_open_url: vi.fn<BrowserBridge["calendar_open_url"]>(done),
  browser_subscribe: vi.fn<BrowserBridge["browser_subscribe"]>((handler) => {
    emit = (event) => act(() => handler(event));
    return () => {};
  }),
});
let bridge: ReturnType<typeof makeBridge>;
let covered: Element | null;
const onOpenNote = vi.fn();

const pane = () => (
  <BrowserPane bridge={bridge} script="S" state={readBrowser()!} wikiVersion={0} onOpenNote={onOpenNote} />
);
const say = (message: object, url = PAGE) =>
  emit({ type: "message", url, text: JSON.stringify({ url: PAGE, ...message }) });
const openPage = (href = PAGE) => {
  openBrowser(href);
  const view = render(pane());
  emit({ type: "loading", url: PAGE });
  emit({ type: "title", title: "A page" });
  say({ type: "ready" });
  return view;
};
const textOf = (title: string) => String(store.get(title)?.fields.text ?? "");
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  store = installWiki();
  bridge = makeBridge();
  covered = null;
  const box = { x: 10, y: 20, left: 10, top: 20, width: 300, height: 200 } as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box);
  document.elementFromPoint = () => covered ?? document.querySelector(".tiddly-browser-page");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onOpenNote.mockClear();
});

describe("the native view", () => {
  it("opens on its place in the pane, and closes with it", () => {
    const { unmount } = openPage();
    expect(bridge.browser_open).toHaveBeenCalledWith(PAGE, { x: 10, y: 20, width: 300, height: 200 }, "S");
    unmount();
    expect(bridge.browser_close).toHaveBeenCalled();
  });

  it("hides while a menu or dialog covers any of it", async () => {
    openPage();
    covered = document.body;
    await waitFor(() => expect(bridge.browser_place).toHaveBeenLastCalledWith(null));
    covered = null;
    await waitFor(() => expect(bridge.browser_place).toHaveBeenLastCalledWith(expect.objectContaining({ x: 10 })));
  });

  it("goes to another place on the open page without loading it again", () => {
    const { rerender } = openPage();
    openBrowser(REF);
    rerender(pane());
    expect(bridge.browser_open).toHaveBeenCalledTimes(1);
    expect(bridge.browser_send).toHaveBeenCalledWith({ type: "goto", ref: REF });
  });

  it("goes to the place once a new page is there", () => {
    openPage(REF);
    expect(bridge.browser_send).toHaveBeenCalledWith({ type: "goto", ref: REF });
  });

  it("opens a typed address and refuses anything else", async () => {
    openBrowser();
    render(pane());
    const input = screen.getByRole("textbox", { name: "Web address" });
    await userEvent.type(input, "file:///etc/passwd{Enter}");
    expect(readBrowser()?.href).toBe("");
    expect(screen.getByRole("status").textContent).toContain("Enter a web address");
    await userEvent.clear(input);
    await userEvent.type(input, "example.com{Enter}");
    expect(readBrowser()?.href).toBe("https://example.com/");
  });

  it("says why a page did not open", async () => {
    bridge.browser_open.mockRejectedValueOnce("No view");
    openPage();
    expect((await screen.findByRole("alert")).textContent).toBe("No view");
  });

  it("closes", async () => {
    openPage();
    await userEvent.click(button("Close web browser"));
    expect(store.has(BROWSER_STATE_TITLE)).toBe(false);
  });
});

it("gives the notes a thin column beside the page, of a width that can be changed", async () => {
  openBrowser(PAGE);
  const { container, unmount } = render(<div className="tiddly-main">{pane()}</div>);
  const row = container.firstElementChild as HTMLElement;
  const noteWidth = () => row.style.getPropertyValue("--tiddly-note-width");
  expect(noteWidth()).toBe("360px");
  screen.getByRole("separator", { name: "Resize notes" }).focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(noteWidth()).toBe("344px");
  unmount();
  expect(noteWidth()).toBe("");
  localStorage.clear();
});

describe("notes", () => {
  it("quotes a selection into a new note, opens it and marks the quote", async () => {
    openPage();
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Quote"));
    expect(textOf("A page")).toBe(`<<<\ntwo words\n\n[ext[A page|${REF}]]\n<<<\n`);
    expect(onOpenNote).toHaveBeenCalledWith("A page");
    expect(bridge.browser_send).toHaveBeenLastCalledWith({ type: "marks", refs: [REF] });
    expect(screen.getByRole("combobox", { name: "Add to note" })).toHaveProperty("value", "A page");
  });

  it("adds to the draft of a note that is being edited, and keeps its fields", async () => {
    store = installWiki();
    const { wiki } = (globalThis as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw;
    wiki.addTiddler({ title: "Mine", type: "text/x-markdown", text: "old" });
    wiki.addTiddler({ title: "Draft", "draft.of": "Mine", type: "text/x-markdown", text: "new words", tags: "x" });
    wiki.addTiddler({ title: "$:/StoryList", list: ["Mine"] });
    openPage();
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Link"));
    expect(textOf("Draft")).toBe(`new words\n\n[A page](${REF})\n`);
    expect(textOf("Mine")).toBe("old");
    expect(store.get("Draft")?.fields.tags).toBe("x");
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it("leaves a drawing that holds a link to the page as it is, and still marks its link", async () => {
    store = installWiki();
    const { wiki } = (globalThis as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw;
    const drawing = JSON.stringify({ elements: [{ link: REF }] });
    wiki.addTiddler({ title: "Sketch", type: "application/vnd.excalidraw+json", text: drawing });
    openPage();
    expect(bridge.browser_send).toHaveBeenLastCalledWith({ type: "marks", refs: [REF] });
    expect(screen.queryByRole("option", { name: "Sketch" })).toBeNull();
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Quote"));
    expect(textOf("Sketch")).toBe(drawing);
    expect(() => addToNote("Sketch", "A page", () => "more")).toThrow("Sketch is not a text note");
    expect(() => addClip("Sketch", "A page", "png", REF)).toThrow("Sketch is not a text note");
    expect(textOf("Sketch")).toBe(drawing);
    expect(store.has("A page clip.png")).toBe(false);
  });

  it("adds an image that was picked", async () => {
    openPage();
    await userEvent.click(button("Image or link"));
    expect(bridge.browser_send).toHaveBeenLastCalledWith({ type: "mode", mode: "pick" });
    say({ type: "asset", asset: { src: "https://cdn.test/cat.png", name: "Cat", kind: "image" } });
    await userEvent.click(button("Add image"));
    expect(textOf("A page")).toContain("[img[Cat|https://cdn.test/cat.png]]");
    expect(textOf("A page")).toContain("asset=https%3A%2F%2Fcdn.test%2Fcat.png");
  });

  const rect = { x: 0, y: 0, width: 50, height: 40, viewWidth: 300 };
  const asset = { src: "https://cdn.test/cat.png", name: "Cat", kind: "image" };

  it("ignores a clip or an asset that nobody asked for", async () => {
    openPage();
    say({ type: "clip", rect, place: PLACE });
    say({ type: "asset", asset });
    await userEvent.click(button("Image or link"));
    say({ type: "clip", rect, place: PLACE });
    await userEvent.click(button("Clip"));
    say({ type: "asset", asset });
    await userEvent.click(button("Clip"));
    say({ type: "clip", rect, place: PLACE });
    expect(bridge.browser_snapshot).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Add image" })).toBeNull();
    expect(store.has("A page")).toBe(false);
  });

  it("takes one result for each time a tool is chosen", async () => {
    openPage();
    await userEvent.click(button("Clip"));
    say({ type: "clip", rect, place: PLACE });
    say({ type: "clip", rect, place: PLACE });
    await waitFor(() => expect(textOf("A page")).toContain("clip.png"));
    expect(bridge.browser_snapshot).toHaveBeenCalledTimes(1);
    await userEvent.click(button("Image or link"));
    say({ type: "asset", asset });
    say({ type: "asset", asset: { ...asset, name: "Dog" } });
    expect(screen.queryByText("Dog")).toBeNull();
    expect(button("Add image")).toBeTruthy();
  });

  it.each(["ready", "loading"])("turns the tool off in the pane and the page on %s", async (type) => {
    openPage();
    await userEvent.click(button("Clip"));
    if (type === "ready") say({ type: "ready" });
    else emit({ type: "loading", url: PAGE });
    expect(button("Clip").getAttribute("aria-pressed")).toBe("false");
    expect(bridge.browser_send.mock.calls.filter(([message]) => message.type === "mode").at(-1)).toEqual([
      { type: "mode", mode: "read" },
    ]);
    say({ type: "clip", rect, place: PLACE });
    expect(bridge.browser_snapshot).not.toHaveBeenCalled();
  });

  it("saves a clip as an image that links back to its place", async () => {
    openPage();
    await userEvent.click(button("Clip"));
    bridge.browser_send.mockClear();
    say({ type: "clip", rect, place: PLACE });
    await waitFor(() => expect(textOf("A page")).toContain("[img[A page clip.png]]"));
    const { fields } = store.get("A page clip.png")!;
    const calls = bridge.browser_send.mock;
    const isRead = ([message]: [ToPage]) => message.type === "mode" && message.mode === "read";
    const restored = calls.invocationCallOrder[calls.calls.findIndex(isRead)] ?? 0;
    expect(restored).toBeGreaterThan(bridge.browser_snapshot.mock.invocationCallOrder[0]!);
    expect(fields).toMatchObject({ type: "image/png", text: "shot-cut", "web-source": REF });
  });

  it("offers only what was picked last, and says how to use the tool that is on", async () => {
    openPage();
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Quote"));
    await userEvent.click(button("Image or link"));
    say({ type: "asset", asset });
    await userEvent.click(button("Clip"));
    expect(screen.queryByRole("button", { name: "Add image" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Drag a box");
  });

  it("does not carry what it said over to the next page", async () => {
    openPage();
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Quote"));
    expect(screen.getByRole("status").textContent).toContain("Quote added");
    say({ type: "ready", url: "https://example.com/b" });
    expect(screen.getByRole("status").textContent).toContain("Select text");
  });

  it("ignores messages from another site than the page they name", () => {
    openPage();
    say({ type: "selection", place: PLACE }, "https://evil.test/");
    expect(screen.queryByRole("button", { name: "Quote" })).toBeNull();
  });
});

it("says where pages open when there is no app", () => {
  openBrowser(PAGE);
  render(<BrowserPane script="" state={readBrowser()!} wikiVersion={0} onOpenNote={onOpenNote} />);
  expect(screen.getByText("Web pages open only in the Tiddly app.")).toBeTruthy();
});
