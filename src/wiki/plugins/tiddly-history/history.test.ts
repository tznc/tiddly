import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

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

type BridgeHost = Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Record<string, unknown> };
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
    expect(TiddlerCtor).toHaveBeenCalledWith({ title: "Note" }, { fields: { title: "Note", text: "three" } }, { title: "Note", text: "two" });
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

describe("HistoryPanel", () => {
  afterEach(() => {
    cleanup();
    setBridge(undefined);
    setTw(undefined);
    vi.restoreAllMocks();
  });

  it("lists versions on open and restores the selected one", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyRestoreVersion = vi.fn().mockResolvedValue({ revision: "4" });
    const twGetTiddler = vi.fn().mockResolvedValue({ title: "Note", text: "restored" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: vi.fn(),
      history_restore_version: historyRestoreVersion,
      tw_get_tiddler: twGetTiddler,
    });
    setTw({
      Tiddler: function (this: unknown, ...parts: unknown[]) {
        Object.assign(this as object, ...parts);
      },
      wiki: { getTiddler: vi.fn(), addTiddler: vi.fn() },
    });

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await waitFor(() => expect(historyListVersions).toHaveBeenCalledWith("Note"));

    await screen.findByText("Revision 3");
    await screen.findByText("Deleted");

    const restoreButtons = screen.getAllByRole("button", { name: /Restore/i });
    fireEvent.click(restoreButtons[1]);

    await waitFor(() => expect(historyRestoreVersion).toHaveBeenCalledWith("Note", 2));
    await screen.findByText("Restored");
  });

  it("shows an explicit error instead of silently failing when the bridge is missing", async () => {
    setBridge(undefined);
    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText(/Failed to load history/i);
  });

  it("previews a version's content in a modal before restoring it", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyGetVersion = vi.fn().mockResolvedValue({
      title: "Note",
      text: "Second draft body",
      type: "text/vnd.tiddlywiki",
      tags: "draft",
    });
    const historyRestoreVersion = vi.fn().mockResolvedValue({ revision: "4" });
    const twGetTiddler = vi.fn().mockResolvedValue({ title: "Note", text: "Second draft body" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: historyRestoreVersion,
      tw_get_tiddler: twGetTiddler,
    });
    setTw({
      Tiddler: function (this: unknown, ...parts: unknown[]) {
        Object.assign(this as object, ...parts);
      },
      wiki: { getTiddler: vi.fn(), addTiddler: vi.fn() },
    });

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await waitFor(() => expect(historyListVersions).toHaveBeenCalledWith("Note"));
    await screen.findByText("Revision 2");

    const previewButtons = screen.getAllByRole("button", { name: /Preview/i });
    fireEvent.click(previewButtons[1]);

    await waitFor(() => expect(historyGetVersion).toHaveBeenCalledWith("Note", 2));
    await screen.findByText(/Preview · Note/i);
    await screen.findByText("Second draft body");
    await screen.findByText("draft");

    fireEvent.click(screen.getByRole("button", { name: /Restore this version/i }));
    await waitFor(() => expect(historyRestoreVersion).toHaveBeenCalledWith("Note", 2));

    // Restoring returns to the list view, which reflects the new "Restored" state.
    await screen.findByText(/Version history · Note/i);
    await screen.findByText("Restored");
  });

  it("navigates back from the preview to the version list without restoring", async () => {
    const historyListVersions = vi.fn().mockResolvedValue(exampleVersions);
    const historyGetVersion = vi.fn().mockResolvedValue({ title: "Note", text: "Second draft body" });
    setBridge({
      history_list_versions: historyListVersions,
      history_get_version: historyGetVersion,
      history_restore_version: vi.fn(),
      tw_get_tiddler: vi.fn(),
    });

    render(React.createElement(HistoryPanel, { title: "Note" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    await screen.findByText("Revision 2");

    fireEvent.click(screen.getAllByRole("button", { name: /Preview/i })[1]);
    await screen.findByText(/Preview · Note/i);

    fireEvent.click(screen.getByRole("button", { name: "Back to versions" }));
    await screen.findByText(/Version history · Note/i);
    expect(screen.queryByText(/Preview · Note/i)).toBeNull();
  });
});
