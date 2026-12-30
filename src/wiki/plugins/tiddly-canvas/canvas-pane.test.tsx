import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NOTICE_EVENT, type Notice } from "../lib/notice";
import {
  CANVAS_LOCATE_STATE_TITLE,
  CANVAS_OPEN_STATE_TITLE,
  CANVAS_TAG,
  parseLayout,
  readCanvasLinks,
} from "./canvas-core";
import { followRename } from "../lib/follow-rename";
import { CanvasPane } from "./canvas-pane";
import { followCanvasRename } from "./canvas-wiki";
import { dropOn, FakeTiddler, installFakeWiki } from "./test-wiki";

const seedCanvas = (store: Map<string, FakeTiddler>, title: string, text = "{}") =>
  store.set(title, new FakeTiddler({ title, tags: CANVAS_TAG, type: "application/json", text }));

const openState = (store: Map<string, FakeTiddler>) => String(store.get(CANVAS_OPEN_STATE_TITLE)?.fields.text ?? "");

afterEach(cleanup);

describe("CanvasPane", () => {
  it("switches between canvases", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha");
    seedCanvas(store, "Beta");
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    const select = screen.getByRole("combobox", { name: "Canvas" });
    expect(select).toHaveProperty("value", "Alpha");
    await userEvent.selectOptions(select, "Beta");
    expect(openState(store)).toBe("Beta");
  });

  it("lists no draft of a canvas as a canvas of its own", () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha");
    store.set("Draft", new FakeTiddler({ title: "Draft", tags: CANVAS_TAG, "draft.of": "Alpha" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Alpha"]);
  });

  it("creates a new canvas with a free title and opens it", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Untitled");
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Untitled" }));
    render(<CanvasPane />);
    await userEvent.click(screen.getByRole("button", { name: "New canvas" }));
    expect(store.get("Untitled 2")?.fields.tags).toBe(CANVAS_TAG);
    expect(openState(store)).toBe("Untitled 2");
  });

  it("gives a new canvas no title that drawn links or Trash still use", async () => {
    const store = installFakeWiki();
    const text = '<div class="tiddly-canvas-links" data-canvas="Untitled">[[A]]</div>';
    store.set("Plan", new FakeTiddler({ title: "Plan", text }));
    const items = { "Untitled 2": { fields: { title: "Untitled 2" }, trashedAt: "2026-01-01" } };
    store.set("$:/TiddlyTrash", new FakeTiddler({ text: JSON.stringify({ version: 1, items }) }));
    render(<CanvasPane />);
    await userEvent.click(screen.getByRole("button", { name: "New canvas" }));
    expect(openState(store)).toBe("Untitled 3");
  });

  it("closes the pane", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha");
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    await userEvent.click(screen.getByRole("button", { name: "Close canvas" }));
    expect(openState(store)).toBe("");
  });

  it("tells the user how to add cards to an empty canvas", () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha");
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    expect(screen.getByText(/drag a tiddler from the story river/i)).toBeTruthy();
  });

  it("says a damaged canvas could not be read, and leaves its data alone", async () => {
    const store = installFakeWiki();
    const damaged = '{"Note":"0,0",}';
    seedCanvas(store, "Alpha", damaged);
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    const onEdit = vi.fn();
    render(<CanvasPane onEdit={onEdit} />);
    expect(screen.getByRole("alert").textContent).toMatch(/could not be read/i);
    expect(screen.queryByText(/0 cards/)).toBeNull();
    expect(screen.queryByText(/drag a tiddler from the story river/i)).toBeNull();
    expect(screen.queryByTestId("canvas-background")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Edit note" }));
    expect(onEdit).toHaveBeenCalledWith("Alpha");
    expect(store.get("Alpha")?.fields.text).toBe(damaged);
  });

  it("shows the open canvas's cards", () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", '{"Note":"0,0"}');
    store.set("Note", new FakeTiddler({ title: "Note", text: "Body" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    expect(screen.getByRole("button", { name: /^Note/ })).toBeTruthy();
    expect(screen.queryByText(/drag a tiddler from the story river/i)).toBeNull();
  });

  it("opens a clicked card in the story river", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", '{"Note":"0,0"}');
    store.set("Note", new FakeTiddler({ title: "Note", text: "Body" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    const onOpen = vi.fn();
    render(<CanvasPane onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: /^Note/ }));
    expect(onOpen).toHaveBeenCalledWith("Note");
  });

  it("locates the tiddler named in the locate state, then clears it", () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", '{"Note":"0,0"}');
    store.set("Note", new FakeTiddler({ title: "Note", text: "Body" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    store.set(CANVAS_LOCATE_STATE_TITLE, new FakeTiddler({ title: CANVAS_LOCATE_STATE_TITLE, text: "Note" }));
    render(<CanvasPane />);
    expect(screen.getByRole("button", { name: /^Note/ }).getAttribute("aria-pressed")).toBe("true");
    expect(store.get(CANVAS_LOCATE_STATE_TITLE)?.fields.text).toBe("");
  });

  it("saves a dropped tiddler into the canvas, even when it is empty", () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha");
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    act(() => dropOn(screen.getByTestId("canvas-background"), { "text/plain": "Note" }, 110, 44));
    expect(parseLayout(String(store.get("Alpha")?.fields.text))).toEqual({ Note: { x: 0, y: 0 } });
    expect(store.get("Alpha")?.fields.tags).toBe(CANVAS_TAG);
  });

  it("adds a dropped card to a draft of the canvas too, so that saving the draft keeps it", () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha");
    store.set("Draft", new FakeTiddler({ title: "Draft", text: '{"Typed":"5,5"}', "draft.of": "Alpha" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    act(() => dropOn(screen.getByTestId("canvas-background"), { "text/plain": "Note" }, 110, 44));
    const draft = parseLayout(String(store.get("Draft")?.fields.text));
    expect(draft).toEqual({ Typed: { x: 5, y: 5 }, Note: { x: 0, y: 0 } });
    expect(parseLayout(String(store.get("Alpha")?.fields.text))).toEqual({ Note: { x: 0, y: 0 } });
  });

  it("removes a card from the canvas without deleting the tiddler", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", '{"Note":"0,0"}');
    store.set("Note", new FakeTiddler({ title: "Note", text: "Body" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    await userEvent.click(screen.getByRole("button", { name: /^Note/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remove Note from canvas" }));
    expect(parseLayout(String(store.get("Alpha")?.fields.text))).toEqual({});
    expect(store.has("Note")).toBe(true);
  });

  it("writes a drawn link into the source tiddler's canvas links, and removes it", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", '{"A":"0,0","B":"300,0"}');
    store.set("A", new FakeTiddler({ title: "A", text: "Body of A.", tags: "Idea" }));
    store.set("B", new FakeTiddler({ title: "B", text: "" }));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    const text = String(store.get("A")?.fields.text);
    expect(text.startsWith("Body of A.")).toBe(true);
    expect(readCanvasLinks(text, "Alpha")).toEqual(["B"]);
    expect(store.get("A")?.fields.tags).toBe("Idea");

    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Links (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to B" }));
    expect(store.get("A")?.fields.text).toBe("Body of A.");
  });

  const openAlpha = (layout: string, notes: Array<{ title: string; text?: string; type?: string }>) => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", layout);
    for (const note of notes) store.set(note.title, new FakeTiddler(note));
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    return store;
  };

  const notices: Notice[] = [];
  const onNotice = (event: Event) => notices.push((event as CustomEvent<Notice>).detail);
  window.addEventListener(NOTICE_EVENT, onNotice);
  afterEach(() => {
    notices.length = 0;
    vi.restoreAllMocks();
  });
  const undo = () => act(() => notices.at(-1)!.action!.run());
  const positions = (store: Map<string, FakeTiddler>) => parseLayout(String(store.get("Alpha")?.fields.text));
  const press = async (name: RegExp, keys: string) => {
    act(() => screen.getByRole("button", { name }).focus());
    await userEvent.keyboard(keys);
  };

  it.each([
    ["a note", [{ title: "A", text: "Body" }], "Removed “A” from this canvas. The note is kept."],
    ["a missing note", [], "Removed “A” from this canvas."],
  ])("undoes the removal of %s's card, and no other change", async (_name, notes, said) => {
    const store = openAlpha('{"A":"40,50","B":"300,0"}', [{ title: "B", text: "" }, ...notes]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remove A from canvas" }));
    expect(notices.map((notice) => [notice.text, notice.action?.label])).toEqual([[said, "Undo"]]);
    await press(/^B/, "{ArrowDown}");
    act(() => notices[0].action!.run());
    expect(positions(store)).toEqual({ A: { x: 40, y: 50 }, B: { x: 300, y: 10 } });
  });

  it("undoes a run of arrow-key moves of one card in one step, and a later run by itself", async () => {
    const store = openAlpha('{"A":"0,0","B":"300,0"}', []);
    const now = vi.spyOn(Date, "now").mockReturnValue(0);
    await press(/^A/, "{ArrowRight}{ArrowRight}{ArrowDown}");
    expect(notices.at(-1)?.text).toBe("Moved “A”.");
    expect(positions(store)?.A).toEqual({ x: 20, y: 10 });
    undo();
    expect(positions(store)?.A).toEqual({ x: 0, y: 0 });

    await press(/^A/, "{ArrowRight}");
    const afterTheNotice = 60_000;
    now.mockReturnValue(afterTheNotice);
    await press(/^A/, "{ArrowRight}");
    undo();
    expect(positions(store)?.A).toEqual({ x: 10, y: 0 });

    await press(/^B/, "{ArrowRight}");
    await press(/^A/, "{ArrowRight}");
    undo();
    expect(positions(store)).toEqual({ A: { x: 10, y: 0 }, B: { x: 310, y: 0 } });
  });

  it("undoes a drop that moved a card, and says nothing about a new card", async () => {
    const store = openAlpha('{"A":"40,50"}', []);
    act(() => dropOn(screen.getByTestId("canvas-background"), { "text/plain": "B" }, 110, 44));
    expect(notices).toEqual([]);
    await act(async () => dropOn(screen.getByTestId("canvas-background"), { "text/plain": "A" }, 110, 44));
    undo();
    expect(positions(store)).toEqual({ A: { x: 40, y: 50 }, B: { x: 0, y: 0 } });
  });

  it("undoes a removed link, keeping text written since", async () => {
    const link = '<div class="tiddly-canvas-links" data-canvas="Alpha">[[B]]</div>';
    const store = openAlpha('{"A":"0,0","B":"300,0"}', [
      { title: "A", text: `Body\n\n${link}` },
      { title: "B", text: "" },
    ]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Links (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to B" }));
    expect(notices.at(-1)?.text).toBe("Removed the link from “A” to “B”.");
    store.set("A", new FakeTiddler({ title: "A", text: "Body, rewritten" }));
    undo();
    expect(store.get("A")?.fields.text).toBe(`Body, rewritten\n\n${link}`);
  });

  it("brings a removed link back as Markdown in a Markdown note", async () => {
    const text = "Body\n\nCanvas links (Alpha): [B](<#B>)";
    const store = openAlpha('{"A":"0,0","B":"300,0"}', [
      { title: "A", type: "text/x-markdown", text },
      { title: "B", text: "" },
    ]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Links (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to B" }));
    expect(store.get("A")?.fields.text).toBe("Body");
    undo();
    expect(store.get("A")?.fields.text).toBe(text);
  });

  const zoomBarAt = (topAboveWindowBottom: () => number, bottomAboveWindowBottom = 12) =>
    vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(
        () => ({ top: innerHeight - topAboveWindowBottom(), bottom: innerHeight - bottomAboveWindowBottom }) as DOMRect,
      );

  it.each([
    ["linked note", "B"],
    ["source note", "A"],
    ["canvas", "Alpha"],
  ])("says so, instead of undoing, when the %s was renamed", async (_name, title) => {
    const link = '<div class="tiddly-canvas-links" data-canvas="Alpha">[[B]]</div>';
    const store = openAlpha('{"A":"0,0","B":"300,0"}', [
      { title: "A", text: `Body\n\n${link}` },
      { title: "B", text: "" },
    ]);
    zoomBarAt(() => 42);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Links (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to B" }));
    store.delete(title);
    await act(async () => notices.at(-1)!.action!.run());
    expect([...store.values()].some((tiddler) => String(tiddler.fields.text).includes("[[B]]"))).toBe(false);
    expect(store.has(title)).toBe(false);
    expect(notices.at(-1)).toEqual({
      text: `“${title}” was renamed or deleted, so the change was not undone.`,
      bottom: 50,
    });
  });

  it("puts the notice above the zoom bar as it is once the change is drawn", async () => {
    openAlpha('{"A":"0,0","B":"300,0"}', [
      { title: "A", text: '<div class="tiddly-canvas-links" data-canvas="Alpha">[[B]]</div>' },
      { title: "B", text: "" },
    ]);
    const linksButtonIsUp = () => screen.queryByRole("button", { name: "Links (1)" });
    zoomBarAt(() => (linksButtonIsUp() ? 100 : 42));
    await press(/^A/, "{ArrowRight}");
    expect(notices.map((notice) => notice.bottom)).toEqual([108]);
  });

  it.each([
    ["above a zoom bar at the window's bottom", 42, 12, 50],
    ["above a zoom bar there that has grown tall", 370, 12, 378],
    ["where it always is under a zoom bar higher up", 400, 370, undefined],
  ])("puts the notice %s", async (_name, top, below, bottom) => {
    openAlpha('{"A":"0,0"}', []);
    zoomBarAt(() => top, below);
    await press(/^A/, "{ArrowRight}");
    expect(notices.at(-1)?.bottom).toBe(bottom);
  });

  it("does not bring back a canvas that was deleted before Undo", async () => {
    const store = openAlpha('{"A":"0,0"}', []);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remove A from canvas" }));
    store.delete("Alpha");
    undo();
    expect(store.has("Alpha")).toBe(false);
  });

  it.each([
    ["a PDF", [{ title: "A", text: "JVBERi0=", type: "application/pdf" }]],
    ["a drawing", [{ title: "A", text: "{}", type: "application/vnd.excalidraw+json" }]],
    ["a missing note", []],
  ])("offers no link from %s", async (_name, notes) => {
    openAlpha('{"A":"0,0"}', notes);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    expect(screen.getByRole("button", { name: "Remove A from canvas" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link A to another card" })).toBeNull();
  });

  it("says why it cannot link to a title that a link cannot hold", async () => {
    const store = openAlpha('{"A":"0,0","Pros | Cons":"300,0"}', [
      { title: "A", text: "Body" },
      { title: "Pros | Cons", text: "" },
    ]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^Pros/ }));
    expect(screen.getByRole("alert").textContent).toContain("Cannot link to Pros | Cons");
    expect(store.get("A")?.fields.text).toBe("Body");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the refusal when a new link is started from the refused card", async () => {
    openAlpha('{"A":"0,0","Pros | Cons":"300,0"}', [{ title: "A" }, { title: "Pros | Cons" }]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^Pros/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link Pros | Cons to another card" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("offers a link from a text/markdown note", async () => {
    openAlpha('{"A":"0,0"}', [{ title: "A", text: "Body", type: "text/markdown" }]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    expect(screen.getByRole("button", { name: "Link A to another card" })).toBeTruthy();
  });

  it("draws a link from a Markdown note to a title that wikitext could not hold", async () => {
    const store = openAlpha('{"A":"0,0","Pros | Cons":"300,0"}', [
      { title: "A", text: "Body", type: "text/x-markdown" },
      { title: "Pros | Cons", text: "" },
    ]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^Pros/ }));
    expect(store.get("A")?.fields.text).toBe("Body\n\nCanvas links (Alpha): [Pros \\| Cons](<#Pros | Cons>)");
  });

  it("names the closing ] when it refuses a title that ends in one", async () => {
    openAlpha('{"A":"0,0","Note [1]":"300,0"}', [{ title: "A" }, { title: "Note [1]" }]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^Note/ }));
    expect(screen.getByRole("alert").textContent).toContain("or end with ]");
  });

  it("only cancels the link when the source card is clicked again", async () => {
    openAlpha('{"Note [1]":"0,0"}', [{ title: "Note [1]" }]);
    await userEvent.click(screen.getByRole("button", { name: /^Note/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link Note [1] to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^Note \[1\]$/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Click a card to link/)).toBeNull();
  });

  it("does not create a note that was deleted while it was being linked from", async () => {
    const store = openAlpha('{"A":"0,0","B":"300,0"}', [
      { title: "A", text: "Body" },
      { title: "B", text: "" },
    ]);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    store.delete("A");
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    expect(store.has("A")).toBe(false);
  });

  it("adds and removes a drawn link in every draft of the source too, keeping what was typed", async () => {
    const store = installFakeWiki();
    seedCanvas(store, "Alpha", '{"A":"0,0","B":"300,0"}');
    store.set("A", new FakeTiddler({ title: "A", text: "Saved." }));
    store.set("B", new FakeTiddler({ title: "B", text: "" }));
    const drafts = { "Draft of 'A'": "Saved. Typed.", "Draft 2 of 'A'": "Other draft." };
    for (const [title, text] of Object.entries(drafts)) {
      store.set(title, new FakeTiddler({ title, text, "draft.of": "A", "draft.title": "A" }));
    }
    store.set(CANVAS_OPEN_STATE_TITLE, new FakeTiddler({ title: CANVAS_OPEN_STATE_TITLE, text: "Alpha" }));
    render(<CanvasPane />);
    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Link A to another card" }));
    await userEvent.click(screen.getByRole("button", { name: /^B/ }));
    for (const [title, text] of Object.entries(drafts)) {
      const draft = String(store.get(title)?.fields.text);
      expect(draft.startsWith(text)).toBe(true);
      expect(readCanvasLinks(draft, "Alpha")).toEqual(["B"]);
    }

    await userEvent.click(screen.getByRole("button", { name: /^A/ }));
    await userEvent.click(screen.getByRole("button", { name: "Links (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove link from A to B" }));
    for (const [title, text] of Object.entries(drafts)) expect(store.get(title)?.fields.text).toBe(text);
    expect(store.get("A")?.fields.text).toBe("Saved.");
  });

  it("renames a drawn link's target in a note and its draft, keeping what was typed", () => {
    const store = installFakeWiki();
    const block = (inner: string) => `<div class="tiddly-canvas-links" data-canvas="Alpha">${inner}</div>`;
    store.set("A", new FakeTiddler({ title: "A", text: block("[[B]] saved") }));
    const typed = block(`[[B]] typed, <$link to="B">labelled</$link>`);
    store.set("Draft of 'A'", new FakeTiddler({ title: "Draft of 'A'", text: typed, "draft.of": "A" }));
    followCanvasRename("B", "C");
    expect(store.get("A")?.fields.text).toBe(block("[[C]] saved"));
    expect(store.get("Draft of 'A'")?.fields.text).toBe(block(`typed, <$link to="C">labelled</$link>`));
  });

  it("moves a renamed note's card on a canvas in Trash, and leaves an unreadable store as it is", () => {
    const store = installFakeWiki();
    const item = (tags: string, text: string) => ({ fields: { tags, text }, trashedAt: "2026-01-01" });
    const items = {
      Map: item(CANVAS_TAG, '{"Old":"1,2"}'),
      Damaged: item(CANVAS_TAG, '{"Old":"1,2",}'),
      Data: item("", '{"Old":"1,2"}'),
    };
    store.set(
      "$:/TiddlyTrash",
      new FakeTiddler({ title: "$:/TiddlyTrash", text: JSON.stringify({ version: 1, items }) }),
    );
    followRename("Old", "New");
    const after = JSON.parse(String(store.get("$:/TiddlyTrash")?.fields.text)).items;
    expect(parseLayout(after.Map.fields.text)).toEqual({ New: { x: 1, y: 2 } });
    expect(after.Damaged).toEqual(items.Damaged);
    expect(after.Data).toEqual(items.Data);

    for (const text of ["not json", '{"version":2,"items":{}}']) {
      store.set("$:/TiddlyTrash", new FakeTiddler({ title: "$:/TiddlyTrash", text }));
      followRename("Old", "New");
      expect(store.get("$:/TiddlyTrash")?.fields.text).toBe(text);
    }
  });
});
