import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../src/sync/auth", () => ({ supabase: {} }));
vi.mock("../src/sync/SyncProvider", () => ({
  useSync: () => ({
    state: {
      status: {
        signedIn: false,
        keysReady: false,
        linkedWikiId: null,
        pending: 0,
        nextRoundAt: null,
        queuePosition: null,
      },
      syncing: false,
      lastError: null,
      lastReport: null,
      lastSyncedAt: null,
    },
    driver: { noteError: vi.fn(), requestNow: vi.fn() },
  }),
}));

const { SyncPanelHost } = await import("../src/sync/SyncPanelHost");

describe("SyncPanelHost", () => {
  afterEach(cleanup);

  it("opens when the wiki iframe asks for it (the AI upgrade prompt)", async () => {
    render(<SyncPanelHost />);
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "tiddly:open-sync" } }));
    });
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});
