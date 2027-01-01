import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const { rpc, link } = vi.hoisted(() => ({
  rpc: vi.fn(async () => ({ error: null as object | null })),
  link: { signedIn: false, linkedWikiId: null as string | null },
}));
vi.mock("../src/sync/auth", () => ({ supabase: { rpc } }));
vi.mock("../src/sync/SyncProvider", () => ({
  useSync: () => ({
    state: {
      status: {
        ...link,
        keysReady: false,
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
const askForPanel = (source: Window | null = window) =>
  act(async () => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "tiddly:open-sync" }, source }));
  });

describe("SyncPanelHost", () => {
  afterEach(cleanup);

  it("opens when the wiki iframe asks for it (the AI upgrade prompt)", async () => {
    render(
      <>
        <iframe aria-label="TiddlyWiki" />
        <iframe aria-label="Plugin preview" />
        <SyncPanelHost />
      </>,
    );
    const frame = (label: string) => screen.getByLabelText<HTMLIFrameElement>(label).contentWindow;
    await askForPanel(frame("Plugin preview"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await askForPanel(frame("TiddlyWiki"));
    expect(await screen.findByRole("dialog", { name: "Sync" })).toBeTruthy();
  });

  it("gives the account the new name of a synced wiki, and of no other", async () => {
    const rename = () =>
      act(async () => {
        const data = { type: "tiddly:wiki-renamed", name: "Garden" };
        window.dispatchEvent(new MessageEvent("message", { data, source: window }));
      });
    const view = render(<SyncPanelHost />);
    await rename();
    expect(rpc).not.toHaveBeenCalled();
    Object.assign(link, { signedIn: true, linkedWikiId: "w1" });
    view.rerender(<SyncPanelHost />);
    await rename();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("set_wiki_name", { p_wiki_id: "w1", p_name: "Garden" });
    Object.assign(link, { signedIn: false, linkedWikiId: null });
  });

  it("is named after the button that opens it on the web", async () => {
    vi.stubEnv("MODE", "web");
    vi.resetModules();
    const { openedWiki } = await import("../src/web/open-wiki");
    const web = await import("../src/sync/SyncPanelHost");
    const view = render(<web.SyncPanelHost />);
    await askForPanel();
    expect(await screen.findByRole("dialog", { name: "Save to account" })).toBeTruthy();
    expect(screen.getByText("Sign in with your Google account to save this wiki.")).toBeTruthy();

    openedWiki.id = "6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";
    view.rerender(<web.SyncPanelHost />);
    expect(screen.getByRole("dialog", { name: "Connect to account" })).toBeTruthy();
    vi.unstubAllEnvs();
  });
});
