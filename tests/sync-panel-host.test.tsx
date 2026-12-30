import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const status = vi.hoisted(() => ({
  signedIn: false,
  keysReady: false,
  linkedWikiId: null,
  pending: 0,
  nextRoundAt: null,
  queuePosition: null,
}));
vi.mock("../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/api")>()),
  collabMyInvites: vi.fn(async () => [
    { id: "i-1", wikiId: "w-9", role: "editor", invitedByEmail: "olive@example.com", accepted: false },
  ]),
  collabAcceptInvite: vi.fn(async () => {
    throw "refused: This invite is for another address.";
  }),
  syncListDevices: vi.fn(async () => []),
}));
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
      status,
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
  afterEach(() => {
    cleanup();
    Object.assign(status, { signedIn: false, keysReady: false });
  });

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

  it("says why an invite could not be accepted", async () => {
    Object.assign(status, { signedIn: true, keysReady: true });
    render(<SyncPanelHost />);
    await askForPanel();
    await userEvent.click(await screen.findByRole("button", { name: "Accept" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This invite is for another address.");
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
