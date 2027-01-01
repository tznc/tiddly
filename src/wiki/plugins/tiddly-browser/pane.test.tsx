import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Editor as TiptapEditor } from "@tiptap/core";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserEvent } from "../../../lib/api";
import Editor from "../tiddly-editor/Editor";
import { FakeTiddler } from "../tiddly-canvas/test-wiki";
import { BROWSER_STATE_TITLE, openBrowser, readBrowser } from "./browser-state";
import type { ToPage } from "./messages";
import { notesCiting } from "./notes";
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

  it.each([
    ["https://example.com/a?q={x}", buildRef({ url: "https://example.com/a?q={x}", quote: PLACE.quote })],
    ["https://example.com/a?q=[1]|(2)", buildRef({ url: "https://example.com/a?q=[1]|(2)", quote: PLACE.quote })],
    ["http://[::1]:3000/a", "http://[::1]:3000/a#:~:text=two%20words"],
  ])("does not reload %s, however a link to it spells its brackets", (url, ref) => {
    openBrowser(url);
    const { rerender } = render(pane());
    emit({ type: "loading", url });
    emit({ type: "message", url, text: JSON.stringify({ type: "ready", url }) });
    openBrowser(ref);
    rerender(pane());
    expect(bridge.browser_open).toHaveBeenCalledTimes(1);
    expect(bridge.browser_send).toHaveBeenCalledWith({ type: "goto", ref });
  });

  it("loads another route of a single-page app, then goes to the place", () => {
    const { rerender } = openPage();
    const ref = buildRef({ url: `${PAGE}#/two`, quote: PLACE.quote });
    openBrowser(ref);
    rerender(pane());
    expect(bridge.browser_open).toHaveBeenLastCalledWith(ref, expect.anything(), "S");
    say({ type: "ready", url: `${PAGE}#/two` });
    expect(bridge.browser_send).toHaveBeenLastCalledWith({ type: "goto", ref });
  });

  it("loads the page of a reference again when another page did not load", () => {
    const { rerender } = openPage();
    openBrowser("https://gone.test/");
    rerender(pane());
    emit({ type: "loading", url: "https://gone.test/" });
    emit({ type: "loaded", url: "https://gone.test/" });
    openBrowser(REF);
    rerender(pane());
    expect(bridge.browser_open).toHaveBeenLastCalledWith(REF, expect.anything(), "S");
    bridge.browser_send.mockClear();
    say({ type: "ready" });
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

  it("drops a half typed address when a page is asked for", async () => {
    openBrowser();
    const { rerender } = render(pane());
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Web address" });
    await userEvent.type(input, "my-bank.exampl");
    input.blur();
    expect(input.value).toBe("my-bank.exampl");
    openBrowser(PAGE);
    rerender(pane());
    expect(input.value).toBe(PAGE);
  });

  it("leaves the address box on Enter, so the site of the next page is named", async () => {
    openBrowser();
    render(pane());
    const input = screen.getByRole("textbox", { name: "Web address" });
    await userEvent.type(input, "example{Enter}");
    expect(document.activeElement).toBe(input);
    await userEvent.type(input, ".com{Enter}");
    expect(document.activeElement).not.toBe(input);
  });

  it("names the site apart from the address, so a long host keeps its end", () => {
    const host = "www.mybank.example.com.secure-signin.evil.test";
    openPage();
    emit({ type: "loaded", url: `https://sam:test-password@${host}/login` });
    const input = screen.getByRole("textbox", { name: "Web address" });
    expect(input).toHaveProperty("value", `https://${host}/login`);
    expect(screen.getByText(host).closest("[aria-hidden]")?.textContent).toBe(host);
    emit({ type: "loaded", url: "http://example.com/a" });
    expect(screen.getByText("example.com").closest("[aria-hidden]")?.textContent).toBe("http://example.com");
  });

  it("names the site of the address in the box, while that page is still loading", () => {
    const { rerender } = openPage();
    openBrowser("https://slow.test/");
    rerender(pane());
    expect(screen.getByRole("textbox", { name: "Web address" })).toHaveProperty("value", "https://slow.test/");
    expect(screen.getByText("slow.test").closest("[aria-hidden]")).toBeTruthy();
    expect(screen.queryByText("example.com")).toBeNull();
  });

  it("says why a page did not open", async () => {
    bridge.browser_open.mockRejectedValueOnce("No view");
    openPage();
    expect((await screen.findByRole("alert")).textContent).toBe("No view");
  });

  it("opens only an address that the user asked for, not one from a file in the wiki folder", () => {
    const fromFile = (text: string) =>
      store.set(BROWSER_STATE_TITLE, { fields: { title: BROWSER_STATE_TITLE, text, asked: "7" } } as FakeTiddler);
    fromFile("https://evil.test/");
    const { rerender } = render(pane());
    expect(bridge.browser_open).not.toHaveBeenCalled();
    openBrowser(PAGE);
    rerender(pane());
    fromFile("https://evil.test/");
    rerender(pane());
    expect(bridge.browser_open.mock.calls.map(([url]) => url)).toEqual([PAGE]);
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

  it("says when the selected text cannot be quoted, until other text is selected", () => {
    openPage();
    say({ type: "selection", place: null, isUnquotable: true });
    expect(screen.getByRole("status").textContent).toBe("This text cannot be quoted.");
    say({ type: "selection", place: PLACE });
    expect(screen.getByRole("status").textContent).toBe("Select text on the page to quote it.");
  });

  it("quotes code as a code block", async () => {
    openPage();
    say({ type: "selection", place: { ...PLACE, blocks: [{ text: "  two words", isCode: true }] } });
    await userEvent.click(button("Quote"));
    expect(textOf("A page")).toContain("```\n  two words\n```");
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

  it("forgets a picked image when the page changes its route without loading", async () => {
    openPage();
    await userEvent.click(button("Image or link"));
    say({ type: "asset", asset: { src: "https://cdn.test/cat.png", name: "Cat", kind: "image" } });
    say({ type: "ready", url: "https://example.com/b" });
    expect(screen.queryByRole("button", { name: "Add image" })).toBeNull();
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

  it("keeps a password in an image's address out of the note", async () => {
    openPage();
    await userEvent.click(button("Image or link"));
    say({ type: "asset", asset: { src: "https://sam:test-password@cdn.test/cat.png", name: "Cat", kind: "image" } });
    await userEvent.click(button("Add image"));
    expect(textOf("A page")).toContain("[img[Cat|https://cdn.test/cat.png]]");
    expect(textOf("A page")).not.toContain("test-password");
  });

  it("does not show a password in a picked image's address", async () => {
    openPage();
    await userEvent.click(button("Image or link"));
    say({ type: "asset", asset: { src: "https://sam:test-password@cdn.test/cat.png", name: "", kind: "image" } });
    expect(screen.getByText("https://cdn.test/cat.png")).toBeTruthy();
    expect(screen.queryByText(/test-password/)).toBeNull();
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

  it.each([
    ["https://cdn.test/chart.png", `${PAGE}#:~:asset=https%3A%2F%2Fcdn.test%2Fchart.png`],
    [undefined, `${PAGE}#:~:`],
  ])("gives a clip without text a place, so the note cites the page: %s", async (asset, ref) => {
    openPage();
    await userEvent.click(button("Clip"));
    say({ type: "clip", rect: { x: 0, y: 0, width: 50, height: 40, viewWidth: 300 }, place: null, asset });
    await waitFor(() => expect(store.get("A page clip.png")?.fields["web-source"]).toBe(ref));
    expect(notesCiting(PAGE)).toEqual([{ title: "A page", refs: [ref] }]);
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

  it("goes back to the page's own note, among the notes open beside the page", async () => {
    const { wiki } = (
      globalThis as unknown as {
        $tw: { wiki: { addTiddler(fields: object): void } };
      }
    ).$tw;
    wiki.addTiddler({ title: "$:/StoryList", list: ["A page", "B page"] });
    openPage();
    const quoteNewNote = async () => {
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Add to note" }), "New note");
      say({ type: "selection", place: PLACE });
      await userEvent.click(button("Quote"));
    };
    const picked = () =>
      (
        screen.getByRole("combobox", {
          name: "Add to note",
        }) as HTMLSelectElement
      ).value;
    await quoteNewNote();
    emit({ type: "title", title: "B page" });
    say({ type: "ready", url: "https://example.com/b" });
    await quoteNewNote();
    say({ type: "ready" });
    expect(picked()).toBe("A page");
  });

  it("keeps the picked note on coming back, when it is about the page too", async () => {
    const { wiki } = (globalThis as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw;
    wiki.addTiddler({ title: "Old", type: "text/x-markdown", text: `[old](${REF})` });
    wiki.addTiddler({ title: "Research", type: "text/x-markdown", text: "" });
    wiki.addTiddler({ title: "$:/StoryList", list: ["Research"] });
    openPage();
    const list = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Add to note" });
    await userEvent.selectOptions(list(), "Research");
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Quote"));
    say({ type: "ready", url: "https://example.com/b" });
    say({ type: "ready" });
    expect(list().value).toBe("Research");
  });

  it("keeps the picked note when the page is loaded again", async () => {
    const { wiki } = (globalThis as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw;
    wiki.addTiddler({ title: "Old", type: "text/x-markdown", text: `[old](${REF})` });
    wiki.addTiddler({ title: "Research", type: "text/x-markdown", text: "" });
    wiki.addTiddler({ title: "$:/StoryList", list: ["Research"] });
    openPage();
    const list = screen.getByRole<HTMLSelectElement>("combobox", { name: "Add to note" });
    await userEvent.selectOptions(list, "New note");
    emit({ type: "loading", url: PAGE });
    say({ type: "ready" });
    expect(list.value).toBe("");
  });

  it("keeps the picked note on a page that only a drawing cites", async () => {
    const { wiki } = (globalThis as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw;
    const link = buildRef({ url: "https://example.com/b", quote: PLACE.quote });
    wiki.addTiddler({ title: "Sketch", type: "application/vnd.excalidraw+json", text: `{"link":"${link}"}` });
    wiki.addTiddler({ title: "First", type: "text/x-markdown", text: "" });
    wiki.addTiddler({ title: "Research", type: "text/x-markdown", text: "" });
    wiki.addTiddler({ title: "$:/StoryList", list: ["First", "Research"] });
    openPage();
    const list = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Add to note" });
    await userEvent.selectOptions(list(), "Research");
    say({ type: "ready", url: "https://example.com/b" });
    expect(list().value).toBe("Research");
    expect(bridge.browser_send).toHaveBeenCalledWith({ type: "marks", refs: [link] });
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

it("shows the note on a phone once the user opens one, not when the pane does", async () => {
  const { wiki } = (
    globalThis as unknown as {
      $tw: { wiki: { addTiddler(fields: object): void } };
    }
  ).$tw;
  const navigate = (title: string) =>
    wiki.addTiddler({
      title: "$:/HistoryList",
      text: `${Math.random()}${title}`,
    });
  onOpenNote.mockImplementationOnce(navigate);
  const { rerender } = openPage();
  const next = (version: number) =>
    rerender(
      <BrowserPane bridge={bridge} script="S" state={readBrowser()!} wikiVersion={version} onOpenNote={onOpenNote} />,
    );
  const view = () => screen.getByRole("region", { name: "Web browser" }).dataset.view;
  say({ type: "selection", place: PLACE });
  await userEvent.click(button("Quote"));
  next(1);
  expect(view()).toBe("page");
  navigate("All");
  next(2);
  expect(view()).toBe("note");
});

it("shows the asked address and says it is loading until the page is there", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { rerender } = openPage();
  const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Web address" }).value;
  const ask = (href: string) => {
    openBrowser(href);
    rerender(pane());
  };
  ask("https://slow.test/");
  expect(address()).toBe("https://slow.test/");
  expect(screen.getByRole("status").textContent).toBe("Loading...");
  expect(button("Clip")).toHaveProperty("disabled", true);
  expect(button("Image or link")).toHaveProperty("disabled", true);
  const oldPageAnnouncesItself = () => say({ type: "ready" });
  oldPageAnnouncesItself();
  expect(address()).toBe("https://slow.test/");
  emit({ type: "loading", url: "https://slow.test/" });
  expect(screen.getByRole("status").textContent).toBe("Loading...");
  emit({ type: "loaded", url: "https://slow.test/" });
  expect(button("Clip")).toHaveProperty("disabled", false);
  const askForAPageThatNeverArrives = () => ask("https://gone.test/");
  askForAPageThatNeverArrives();
  act(() => void vi.advanceTimersByTime(30_000));
  expect(screen.getByRole("status").textContent).toContain("did not load");
  expect(address()).toBe("https://slow.test/");
  expect(button("Clip")).toHaveProperty("disabled", false);
  vi.useRealTimers();
});

describe("waiting for a page", () => {
  afterEach(() => void vi.useRealTimers());
  const status = () => screen.getByRole("status").textContent;
  const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Web address" }).value;
  const ask = (rerender: (ui: React.ReactElement) => void, href: string) => {
    openBrowser(href);
    rerender(pane());
  };

  it("gives the tools once the page's script runs, though the load has not finished", () => {
    openPage();
    expect(button("Clip")).toHaveProperty("disabled", false);
    expect(status()).toContain("Select text");
  });

  it("gives the tools back when it gives up, though the page before was still loading", () => {
    vi.useFakeTimers();
    openBrowser(PAGE);
    const { rerender } = render(pane());
    emit({ type: "loading", url: PAGE });
    ask(rerender, "https://gone.test/");
    act(() => void vi.advanceTimersByTime(30_000));
    expect(status()).toContain("did not load");
    expect(button("Clip")).toHaveProperty("disabled", false);
  });

  it("keeps waiting when the page before reports that it finished", () => {
    const { rerender } = openPage();
    ask(rerender, "https://slow.test/");
    emit({ type: "loaded", url: PAGE });
    expect(address()).toBe("https://slow.test/");
    expect(status()).toBe("Loading...");
    expect(button("Clip")).toHaveProperty("disabled", true);
  });

  it.each(["Clip", "Image or link"])("turns %s off when a new address is asked for", async (name) => {
    const { rerender } = openPage();
    await userEvent.click(button(name));
    bridge.browser_send.mockClear();
    ask(rerender, "https://slow.test/");
    expect(button(name).getAttribute("aria-pressed")).toBe("false");
    expect(bridge.browser_send).toHaveBeenCalledWith({ type: "mode", mode: "read" });
  });

  it("knows the asked page is there, however it spells its brackets", () => {
    const { rerender } = openPage();
    ask(rerender, "https://slow.test/?q=%5B1%5D");
    const url = "https://slow.test/?q=[1]";
    say({ type: "ready", url }, url);
    expect(status()).toContain("Select text");
  });

  it("does not wait for a load when the open page is asked for at an anchor", () => {
    const { rerender } = openPage();
    ask(rerender, "https://slow.test/");
    ask(rerender, `${PAGE}#part`);
    expect(bridge.browser_open).toHaveBeenLastCalledWith(`${PAGE}#part`, expect.anything(), "S");
    expect(status()).toContain("Select text");
    expect(button("Clip")).toHaveProperty("disabled", false);
  });
});

it("says where pages open when there is no app", () => {
  openBrowser(PAGE);
  render(<BrowserPane script="" state={readBrowser()!} wikiVersion={0} onOpenNote={onOpenNote} />);
  expect(screen.getByText("Web pages open only in the Tiddly app.")).toBeTruthy();
});

it("keeps what was just typed in the note when a clip is added to it", async () => {
  const fields = { title: "Trip", type: "text/x-markdown", text: "Start" };
  store.set("Trip", new FakeTiddler(fields));
  Object.assign((globalThis as unknown as { $tw: object }).$tw, {
    Wiki: { parsers: {} },
    utils: { isLinkExternal: () => false, decodeURIComponentSafe: decodeURIComponent },
  });
  const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Trip" />);
  const { editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor };
  store.set("$:/StoryList", new FakeTiddler({ title: "$:/StoryList", list: ["Trip"] }));
  openPage();
  await userEvent.click(button("Clip"));
  act(() => void editor.commands.insertContentAt(editor.state.doc.content.size - 1, " typed"));
  expect(textOf("Trip")).toBe("Start");
  say({ type: "clip", rect: { x: 0, y: 0, width: 9, height: 9, viewWidth: 300 }, place: null });
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Clip added to Trip"));
  act(() => void editor.emit("outsideChange", undefined));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(textOf("Trip")).toContain("Start typed\n\n{{A page clip.png}}");
});

describe("a renamed note", () => {
  const list = (titles: string[]) =>
    store.set("$:/StoryList", new FakeTiddler({ title: "$:/StoryList", list: titles }));
  const chosen = () => (screen.getByRole("combobox", { name: "Add to note" }) as HTMLSelectElement).value;
  const rename = (from: string, to: string, hook = "th-renaming-tiddler") => {
    const old = store.get(from)!;
    const draft = hook === "th-saving-tiddler" ? new FakeTiddler(old, { "draft.of": from }) : old;
    const { hooks } = (globalThis as unknown as { $tw: { hooks: { invokeHook: (...args: unknown[]) => unknown } } })
      .$tw;
    act(() => {
      const next = hooks.invokeHook(hook, new FakeTiddler(old, { title: to }), draft) as FakeTiddler;
      store.set(to, next);
      store.delete(from);
      list((store.get("$:/StoryList")!.fields.list as string[]).map((title) => (title === from ? to : title)));
    });
  };
  const start = () => {
    for (const title of ["Alpha", "Beta", "Gamma"]) store.set(title, new FakeTiddler({ title, text: "" }));
    list(["Alpha", "Beta"]);
    return openPage();
  };
  const pick = (title: string) => userEvent.selectOptions(screen.getByRole("combobox", { name: "Add to note" }), title);

  it.each(["th-renaming-tiddler", "th-saving-tiddler"])("stays chosen (%s)", async (hook) => {
    const { rerender } = start();
    await pick("Beta");
    rename("Beta", "Delta", hook);
    rerender(pane());
    expect(chosen()).toBe("Delta");
    say({ type: "selection", place: PLACE });
    await userEvent.click(button("Quote"));
    expect(textOf("Delta")).toContain("two words");
    expect(textOf("Alpha")).toBe("");
  });

  it("stays the offered one when nothing was chosen", () => {
    const { rerender } = start();
    expect(chosen()).toBe("Alpha");
    rename("Alpha", "Zulu");
    list(["Beta", "Zulu"]);
    rerender(pane());
    expect(chosen()).toBe("Zulu");
  });

  it("leaves the choice alone when another note is renamed", async () => {
    const { rerender } = start();
    await pick("Beta");
    rename("Alpha", "Delta");
    rerender(pane());
    expect(chosen()).toBe("Beta");
  });

  it.each(["deleted", "closed"])("is not guessed for a note that is %s while another opens", async (how) => {
    const { rerender } = start();
    await pick("Beta");
    if (how === "deleted") store.delete("Beta");
    list(["Alpha", "Gamma"]);
    rerender(pane());
    expect(chosen()).toBe("Alpha");
  });
});
