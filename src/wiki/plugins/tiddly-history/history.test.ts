import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TwWidget } from "../lib/tw-widget";
import { PreviewHost } from "../tiddly-editor/wikitext/WikitextPreview";
import {
  HistoryPanel,
  formatSnapshotTimestamp,
  loadHistoryVersionFields,
  loadHistoryVersions,
  parseTwTimestamp,
  requireHistoryBridge,
  restoreHistoryVersion,
  type HistoryVersionLite,
} from "./history";

type BridgeHost = Omit<Window, "__TW_TAURI_BRIDGE__"> & { __TW_TAURI_BRIDGE__?: Record<string, unknown> };
type TwHost = typeof globalThis & { $tw?: unknown };

const setBridge = (bridge?: Record<string, unknown>): void => {
  (window as BridgeHost).__TW_TAURI_BRIDGE__ = bridge;
};

const setTw = (tw?: unknown): void => {
  (globalThis as TwHost).$tw = tw;
};

const exampleVersions: HistoryVersionLite[] = [
  { id: 3, changeType: "save", snapshotAt: "20260817053412123", revision: "3" },
  { id: 2, changeType: "save", snapshotAt: "20260817053000000", revision: "2" },
  { id: 1, changeType: "delete", snapshotAt: "20260817052000000", revision: null },
];

describe("tiddly-history bridge runtime", () => {
  afterEach(() => {
    cleanup();
    setBridge(undefined);
    setTw(undefined);
    vi.restoreAllMocks();
  });

  it("bridge resolver throws when history_list_versions is missing", () => {
    setBridge({});
    expect(() => requireHistoryBridge()).toThrow(/history_list_versions API is missing/i);
  });

  it("bridge resolver throws when window bridge is missing entirely", () => {
    setBridge(undefined);
    expect(() => requireHistoryBridge()).toThrow(/window\.__TW_TAURI_BRIDGE__ is missing/i);
  });

  it("loadHistoryVersions and loadHistoryVersionFields call through the bridge", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyGetVersion = vi.fn().mockResolvedValue({ title: "Note", text: "hello" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });

    await expect(loadHistoryVersions("Note")).resolves.toEqual(exampleVersions);
    await expect(loadHistoryVersionFields("Note", 2)).resolves.toEqual({ title: "Note", text: "hello" });
    expect(historyListVersions).toHaveBeenCalledWith("Note");
    expect(historyGetVersion).toHaveBeenCalledWith("Note", 2);
  });

  it("restoreHistoryVersion restores then merges the refreshed fields into $tw.wiki", async () => {
    const historyRestoreVersion = vi.fn().mockResolvedValue({ revision: "4" });
    const twGetTiddler = vi.fn().mockResolvedValue({ title: "Note", text: "two" });
    setBridge({
      history_list_versions: vi.fn(),
      history_get_version: vi.fn(),
      history_restore_version: historyRestoreVersion,
      tw_get_tiddler: twGetTiddler,
    });

    const addTiddler = vi.fn();
    const getTiddler = vi.fn().mockReturnValue({ fields: { title: "Note", text: "three" } });
    const TiddlerCtor = vi.fn(function (this: unknown, ...parts: unknown[]) {
      Object.assign(this as object, ...parts);
    });
    setTw({ Tiddler: TiddlerCtor, wiki: { getTiddler, addTiddler } });

    await restoreHistoryVersion("Note", 2);

    expect(historyRestoreVersion).toHaveBeenCalledWith("Note", 2);
    expect(twGetTiddler).toHaveBeenCalledWith("Note");
    expect(addTiddler).toHaveBeenCalledTimes(1);
    expect(TiddlerCtor).toHaveBeenCalledWith(
      { title: "Note" },
      { fields: { title: "Note", text: "three" } },
      { title: "Note", text: "two" },
    );
  });
});

describe("timestamp formatting", () => {
  it("parses TW's UTC YYYYMMDDHHmmssmmm timestamp format", () => {
    const parsed = parseTwTimestamp("20260817053412123");
    expect(parsed).not.toBeNull();
    expect(parsed?.toISOString()).toBe("2026-08-17T05:34:12.123Z");
  });

  it("returns null for a malformed timestamp instead of throwing", () => {
    expect(parseTwTimestamp("not-a-timestamp")).toBeNull();
  });

  it("falls back to the raw string when formatting cannot parse it", () => {
    expect(formatSnapshotTimestamp("garbage")).toBe("garbage");
  });
});

function makeTw() {
  return {
    Tiddler: function (this: unknown, ...parts: unknown[]) {
      Object.assign(this as object, ...parts);
    },
    wiki: {
      getTiddler: vi.fn(),
      addTiddler: vi.fn(),
      parseText: vi.fn((type: string, text: string) => ({ type, text })),
      makeWidget: vi.fn((parser: { text: string }) => ({
        render(parent: Element) {
          const el = document.createElement("div");
          el.setAttribute("data-rendered-markdown", "true");
          el.textContent = parser.text;
          parent.appendChild(el);
        },
        destroy() {},
      })),
    },
    rootWidget: {},
  };
}

describe("HistoryPanel", () => {
  afterEach(() => {
    cleanup();
    setBridge(undefined);
    setTw(undefined);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("auto-selects and previews the newest version on open, dual-pane", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyGetVersion = vi.fn().mockResolvedValue({
      title: "Note",
      text: "Third draft body",
      type: "text/vnd.tiddlywiki",
      tags: "draft",
    });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await waitFor(() => expect(historyListVersions).toHaveBeenCalledWith("Note"));

    await screen.findByText("Deleted");
    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 3));
    await screen.findByText("Third draft body");
    await screen.findByText("draft");
  });

  it("switches the preview when a different version row is selected", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyGetVersion = vi.fn((_title: string, versionId: number) =>
      Promise.resolve({ title: "Note", text: `body for version ${versionId}` }),
    );
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("body for version 3");

    const versionList = screen.getByRole("list", { name: "Versions" });
    fireEvent.click(within(versionList).getAllByRole("button")[2]);
    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 1));
    await screen.findByText("body for version 1");
  });

  it("renders markdown-typed content as rich text, not raw markdown source", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions.slice(0, 1));
    const historyGetVersion = vi.fn().mockResolvedValue({ title: "Note", text: "**bold**", type: "text/x-markdown" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));

    await waitFor(() => expect(document.querySelector("[data-rendered-markdown]")).toBeTruthy());
    expect(document.querySelector("pre")).toBeNull();
  });

  it("closes when a link in a version opens a note, which would be behind it", async () => {
    setBridge({
      history_list_versions: vi.fn().mockResolvedValue(exampleVersions.slice(0, 1)),
      history_get_version: vi.fn().mockResolvedValue({ title: "Note", text: "a link", type: "text/x-markdown" }),
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    const tw = makeTw();
    setTw(tw);
    const host = { getVariable: vi.fn(), dispatchEvent: vi.fn(() => false) };

    render(
      React.createElement(
        PreviewHost.Provider,
        { value: host as unknown as TwWidget },
        React.createElement(HistoryPanel, { title: "Note" }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("a link");
    const preview = tw.wiki.makeWidget.mock.results[0].value as unknown as TwWidget;

    act(() => void preview.dispatchEvent({ type: "tm-copy-to-clipboard" }));
    act(
      () => void preview.dispatchEvent({ type: "tm-navigate", navigateTo: "Other", navigateSuppressNavigation: true }),
    );
    expect(screen.queryByRole("dialog")).not.toBeNull();
    act(() => void preview.dispatchEvent({ type: "tm-navigate", navigateTo: "Target" }));
    expect(host.dispatchEvent).toHaveBeenLastCalledWith(expect.objectContaining({ navigateTo: "Target" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("renders non-markdown content (code/HTML/wikitext) raw, not as rich text", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions.slice(0, 1));
    const historyGetVersion = vi
      .fn()
      .mockResolvedValue({ title: "Note", text: "<div>raw html</div>", type: "text/html" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));

    await screen.findByText("<div>raw html</div>");
    expect(document.querySelector("pre")).not.toBeNull();
    expect(document.querySelector("[data-rendered-markdown]")).toBeNull();
  });

  it("shows the full document for a markdown diff, with unchanged lines rendered rich and only the changed words highlighted", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions.slice(0, 2));
    const historyGetVersion = vi.fn((_title: string, versionId: number) =>
      Promise.resolve({
        title: "Note",
        type: "text/x-markdown",
        text: versionId === 3 ? "line one\n\nline two changed" : "line one\n\nline two",
      }),
    );
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await waitFor(() =>
      expect(document.querySelector("[data-rendered-markdown]")?.textContent).toBe("line one\n\nline two changed"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 2));
    await waitFor(() => expect(document.querySelector("[data-rendered-markdown]")?.textContent).toBe("line one"));
    expect(screen.getByText("changed").tagName).toBe("INS");
    expect(document.querySelector("del")).toBeNull();
    expect(screen.queryByText(/^\+ /, { ignore: "[data-summary]" })).toBeNull();
  });

  it("shows the full document for a raw (non-markdown) diff, with inline +/- highlights", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions.slice(0, 2));
    const historyGetVersion = vi.fn((_title: string, versionId: number) =>
      Promise.resolve({
        title: "Note",
        type: "text/vnd.tiddlywiki",
        text: versionId === 3 ? "one\ntwo changed\nthree" : "one\ntwo\nthree",
      }),
    );
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await waitFor(() => expect(document.querySelector("pre")?.textContent).toBe("one\ntwo changed\nthree"));

    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 2));
    await screen.findByText("one");
    await screen.findByText("three");
    expect(screen.getByText("changed").tagName).toBe("INS");
    expect(document.querySelector("[data-rendered-markdown]")).toBeNull();
  });

  it("shows a changed Markdown code block as source lines, not as broken Markdown", async () => {
    const historyGetVersion = vi.fn((_title: string, versionId: number) =>
      Promise.resolve({
        title: "Note",
        type: "text/x-markdown",
        text: `\`\`\`\n${versionId === 3 ? "npm ci" : "yarn"}\n\`\`\`\n\nCall Sam.`,
      }),
    );
    setBridge({
      history_list_versions: vi.fn().mockResolvedValue(exampleVersions.slice(0, 2)),
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 2));
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    await waitFor(() => expect(document.querySelector("pre")?.textContent).toContain("- yarn"));
    expect(document.querySelector("pre")?.textContent).toContain("+ npm ci");
    expect(document.querySelector("[data-rendered-markdown]")?.textContent).toBe("Call Sam.");
  });

  it("notes there is no earlier snapshot when diffing the oldest version", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions.slice(2, 3));
    const historyGetVersion = vi
      .fn()
      .mockResolvedValue({ title: "Note", type: "text/vnd.tiddlywiki", text: "only version" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("only version");

    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    await screen.findByText(/Earliest saved version/i);
  });

  const showVersions = async (versions: HistoryVersionLite[], fields: Record<number, Record<string, string>>) => {
    setBridge({
      history_list_versions: vi.fn().mockResolvedValue(versions),
      history_get_version: vi.fn((_title: string, id: number) => Promise.resolve(fields[id])),
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });
    setTw(makeTw());
    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    return screen.findByRole("list", { name: "Versions" });
  };
  const version = (id: number, snapshotAt: string): HistoryVersionLite => ({
    id,
    changeType: "save",
    snapshotAt,
    revision: String(id),
  });

  it("says on each row what changed, with seconds only where two rows share a minute", async () => {
    const list = await showVersions(
      [version(3, "20260817053012000"), version(2, "20260817053001000"), version(1, "20260817052000000")],
      { 3: { text: "Plan.\nSam will call." }, 2: { text: "Plan." }, 1: { text: "Plan." } },
    );
    await within(list).findByText("+ Sam will call.");
    const rows = within(list).getAllByRole("button");
    expect(rows[1].textContent).toContain("No text change");
    expect(rows[0].textContent).toMatch(/:\d\d:12/);
    expect(rows[1].textContent).toMatch(/:\d\d:01/);
    expect(rows[2].textContent).not.toMatch(/:\d\d:00/);
  });

  it("says when a version has no text change, and which tags changed", async () => {
    await showVersions([version(2, "20260817053000000"), version(1, "20260817052000000")], {
      2: { text: "same", tags: "work [[two words]]" },
      1: { text: "same", tags: "errand work" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Changes" }));
    await screen.findByText("No text changes from the version before.");
    await screen.findByText("Tags added: two words");
    await screen.findByText("Tags removed: errand");
  });

  it("marks removed and added Markdown with a sign and words, not only colour", async () => {
    await showVersions([version(2, "20260817053000000"), version(1, "20260817052000000")], {
      2: { text: "Kept.\n\nAdded paragraph.", type: "text/x-markdown" },
      1: { text: "Old words here.\n\nKept.", type: "text/x-markdown" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Changes" }));
    const removed = (await screen.findByText("Removed:")).parentElement!;
    expect(removed.textContent).toContain("−");
    expect(removed.querySelector(".line-through")?.textContent).toBe("Old words here.");
    expect(screen.getByText("Added:").parentElement!.textContent).toContain("+");
  });

  it("scrolls the preview box, and only it, to the first change", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const top = this.hasAttribute("data-changed") ? 500 : 0;
      return { top, bottom: top + 100 } as DOMRect;
    });
    const scrolled = vi.spyOn(Element.prototype, "scrollTop", "set");
    await showVersions([version(2, "20260817053000000"), version(1, "20260817052000000")], {
      2: { text: "one\ntwo changed" },
      1: { text: "one\ntwo" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Changes" }));
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith(468));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("restores the selected version from the detail pane", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyGetVersion = vi.fn().mockResolvedValue({ title: "Note", text: "Second draft body" });
    const historyRestoreVersion = vi.fn().mockResolvedValue({ revision: "4" });
    const twGetTiddler = vi.fn().mockResolvedValue({ title: "Note", text: "Second draft body" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: historyRestoreVersion,
      tw_get_tiddler: twGetTiddler,
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("Second draft body");

    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getAllByRole("button")[1]);
    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 2));

    fireEvent.click(screen.getByRole("button", { name: /Restore this version/i }));
    await waitFor(() => expect(historyRestoreVersion).toHaveBeenCalledWith("Note", 2));
    await waitFor(() => expect(screen.getAllByText("Restored").length).toBeGreaterThanOrEqual(2));

    // A second press would save the same text again and push an older version out.
    const restored = screen.getByRole<HTMLButtonElement>("button", { name: "Restored" });
    await waitFor(() => expect(restored.disabled).toBe(true));
    expect(restored.querySelector(".lucide-check")).not.toBeNull();
    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getAllByRole("button")[0]);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Restore this version" }).disabled).toBe(false);
  });

  it("selects the new save when restoring drops the oldest version from the list", async () => {
    const ten = (first: number) =>
      Array.from({ length: 10 }, (_, i) => version(first - i, `202608170530${String(first - i).padStart(2, "0")}000`));
    const list = vi.fn().mockResolvedValueOnce(ten(10)).mockResolvedValue(ten(11));
    setBridge({
      history_list_versions: list,
      // The new save never answers: the pane must not wait for it.
      history_get_version: vi.fn((_title: string, id: number) =>
        id === 11 ? new Promise(() => {}) : Promise.resolve({ title: "Note", text: `body ${id}` }),
      ),
      history_restore_version: vi.fn().mockResolvedValue({ revision: "11" }),
      tw_get_tiddler: vi.fn().mockResolvedValue({ title: "Note", text: "body 1" }),
    });
    setTw(makeTw());
    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("body 10");
    const rows = () => within(screen.getByRole("list", { name: "Versions" })).getAllByRole("button");
    fireEvent.click(rows()[9]);
    await screen.findByText("body 1");

    const scrolled = vi.spyOn(Element.prototype, "scrollTop", "set");
    fireEvent.click(screen.getByRole("button", { name: "Restore this version" }));
    await waitFor(() => expect(rows()[0].textContent).toContain("Restored"));
    expect(rows()[0].getAttribute("aria-current")).toBe("true");
    expect(scrolled).toHaveBeenCalledWith(0);
    expect(screen.getByText("body 1")).not.toBeNull();
    expect(screen.queryByText("Select a version to preview it.")).toBeNull();
  });

  it("on a phone, chooses a version from a select and restores it", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const historyRestoreVersion = vi.fn().mockResolvedValue({ revision: "4" });
    setBridge({
      history_list_versions: vi.fn().mockResolvedValue(exampleVersions),
      history_get_version: vi.fn((_title: string, id: number) =>
        Promise.resolve({ title: "Note", text: `body ${id}` }),
      ),
      history_restore_version: historyRestoreVersion,
      tw_get_tiddler: vi.fn().mockResolvedValue({ title: "Note", text: "body 1" }),
    });
    setTw(makeTw());

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("body 3");
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Version" });
    const labels = () => Array.from(select.options, (option) => option.textContent);
    const [saved, , deleted] = exampleVersions.map((version) => formatSnapshotTimestamp(version.snapshotAt));
    expect(labels()[0]).toBe(`${saved} · + 3`);
    expect(labels()[2]).toBe(`${deleted} · Deleted`);
    expect(screen.queryByRole("list", { name: "Versions" })).toBeNull();

    fireEvent.change(select, { target: { value: "1" } });
    await screen.findByText("body 1");
    fireEvent.click(screen.getByRole("button", { name: "Restore this version" }));
    await waitFor(() => expect(historyRestoreVersion).toHaveBeenCalledWith("Note", 1));
    await waitFor(() => expect(labels()[2]).toBe(`${deleted} · Deleted · Restored`));
    expect(screen.getAllByRole("button", { name: /Restore/ })).toHaveLength(1);
  });

  it("returns the focus to its button when Esc closes it", async () => {
    setBridge(undefined);
    render(React.createElement(HistoryPanel, { title: "Note" }));
    const trigger = screen.getByRole("button", { name: "Version history" });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("returns the focus to the note's More button when it was opened from that menu", async () => {
    setBridge(undefined);
    const note = document.body.appendChild(document.createElement("div"));
    note.className = "tc-tiddler-frame";
    note.innerHTML = '<button aria-haspopup="menu">more</button><div class="tiddly-note-menu"></div>';
    render(React.createElement(HistoryPanel, { title: "Note" }), { container: note.lastElementChild as HTMLElement });
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "more" })));
    cleanup();
    note.remove();
  });

  it.each([
    ["image/png", "iVBORw0KGgo=", "data:image/png;base64,iVBORw0KGgo="],
    ["image/svg+xml", "<svg/>", "data:image/svg+xml,%3Csvg%2F%3E"],
  ])("shows an %s version as a picture, with no Changes tab", async (type, text, src) => {
    await showVersions([version(1, "20260817052000000")], { 1: { type, text } });
    const picture = await screen.findByRole("img", { name: "Picture in this version" });
    expect(picture.getAttribute("src")).toBe(src);
    expect(screen.queryByRole("button", { name: "Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
    expect(screen.getByRole("button", { name: "Restore this version" })).not.toBeNull();
  });

  it.each([
    ["application/pdf", "This is a PDF. Restore this version to see it."],
    ["application/vnd.excalidraw+json", "This is a drawing. Restore this version to see it."],
  ])("says what a %s version is instead of showing its data", async (type, sentence) => {
    // Changes is open on a note version when the reader picks this one.
    const list = await showVersions([version(2, "20260817053000000"), version(1, "20260817052000000")], {
      2: { text: "a note" },
      1: { type, text: "JVBERi0xLjc" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Changes" }));
    fireEvent.click(within(list).getAllByRole("button")[1]);
    await screen.findByText(sentence);
    expect(screen.queryByText("JVBERi0xLjc")).toBeNull();
    expect(screen.queryByRole("button", { name: "Changes" })).toBeNull();
  });

  const openNote = async (bridge: Record<string, unknown>) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setBridge({
      history_list_versions: vi.fn().mockResolvedValue(exampleVersions),
      history_get_version: vi.fn((_title: string, id: number) => Promise.resolve({ text: `body ${id}` })),
      history_restore_version: vi.fn().mockResolvedValue({ revision: "4" }),
      tw_get_tiddler: vi.fn().mockResolvedValue({ title: "Note", text: "body 3" }),
      ...bridge,
    });
    setTw(makeTw());
    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByRole("dialog");
  };
  const locked = new Error("database is locked");
  const restore = async () => fireEvent.click(await screen.findByRole("button", { name: "Restore this version" }));

  it("says under the Restore button that a restore failed, without the raw error", async () => {
    await openNote({ history_restore_version: vi.fn().mockRejectedValue(locked) });
    await screen.findByText("body 3");
    await restore();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Could not restore this version. Try again.");
    expect(alert.previousElementSibling?.textContent).toContain("Restore this version");
    expect(console.error).toHaveBeenCalledWith(locked);
    expect(screen.queryByText(/database is locked/)).toBeNull();
    // It was about that version.
    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getAllByRole("button")[1]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the note on screen is out of date when only reading it back failed", async () => {
    await openNote({ tw_get_tiddler: vi.fn().mockRejectedValue(locked) });
    await restore();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Restored, but the note on screen is out of date. Reload Tiddly to see it.");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Restored" }).disabled).toBe(true);
  });

  it("offers Try again when the history does not load, and then shows the newest version", async () => {
    await openNote({
      history_list_versions: vi.fn().mockRejectedValueOnce(locked).mockResolvedValue(exampleVersions),
    });
    await screen.findByText("Could not load history.");
    expect(screen.queryByText(/database is locked/)).toBeNull();
    expect(console.error).toHaveBeenCalledWith(locked);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("body 3");
    expect(screen.queryByText("Could not load history.")).toBeNull();
  });

  it("loads a version again when the reader picks it again", async () => {
    await openNote({
      history_list_versions: vi.fn().mockResolvedValue(exampleVersions.slice(0, 1)),
      history_get_version: vi.fn().mockRejectedValueOnce(locked).mockResolvedValue({ text: "body 3" }),
    });
    await screen.findByText("Could not load this version. Pick it again or choose another.");
    expect(console.error).toHaveBeenCalledWith(locked);
    fireEvent.click(within(screen.getByRole("list", { name: "Versions" })).getByRole("button"));
    await screen.findByText("body 3");
  });

  it("focuses the selected version row after a restore", async () => {
    await openNote({});
    await screen.findByText("body 3");
    const rows = () => within(screen.getByRole("list", { name: "Versions" })).getAllByRole("button");
    fireEvent.click(rows()[1]);
    await restore();
    await waitFor(() => expect(document.activeElement).toBe(rows()[1]));
  });

  it("keeps the focus on the Restore button after a failed restore", async () => {
    await openNote({ history_restore_version: vi.fn().mockRejectedValue(locked) });
    await restore();
    await screen.findByRole("alert");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restore this version" })),
    );
  });

  it("shows an explicit error instead of silently failing when the bridge is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setBridge(undefined);
    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("Could not load history.");
  });
});
