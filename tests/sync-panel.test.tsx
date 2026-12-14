import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SyncStatus } from "../src/lib/api";
import type { SyncDriverState } from "../src/sync/driver";
import { SyncPanel, type SyncPanelActions } from "../src/sync/SyncPanel";

const base: SyncDriverState = { status: null, syncing: false, lastError: null, lastReport: null, lastSyncedAt: null };
const withStatus = (status: Partial<SyncStatus>, extra: Partial<SyncDriverState> = {}): SyncDriverState => ({
  ...base,
  status: { signedIn: true, keysReady: true, linkedWikiId: null, pending: 0, ...status },
  ...extra,
});

const actions = (): SyncPanelActions => ({
  signInWithGoogle: vi.fn(async () => {}),
  setupKeys: vi.fn(async () => {}),
  restoreKeys: vi.fn(async () => {}),
  enable: vi.fn(async () => {}),
  listWikis: vi.fn(async () => []),
  join: vi.fn(async () => {}),
  syncNow: vi.fn(),
  openBilling: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
});

const renderPanel = (state: SyncDriverState, a = actions()) => {
  render(<SyncPanel open onOpenChange={() => {}} state={state} actions={a} />);
  return { a, user: userEvent.setup() };
};

describe("SyncPanel", () => {
  afterEach(cleanup);

  it("signs in with Google in the browser", async () => {
    const { a, user } = renderPanel(withStatus({ signedIn: false, keysReady: false }));
    expect(screen.getByText("Sign in with your Google account to sync.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(a.signInWithGoogle).toHaveBeenCalledOnce();
    expect(await screen.findByText("Finish signing in in your browser, then come back here.")).toBeTruthy();
  });

  it("shows why Google sign-in could not start", async () => {
    const a = actions();
    a.signInWithGoogle = vi.fn(async () => {
      throw new Error("Google sign-in is not set up.");
    });
    const { user } = renderPanel(withStatus({ signedIn: false, keysReady: false }), a);
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Google sign-in is not set up.");
    expect(screen.getByText("Sign in with your Google account to sync.")).toBeTruthy();
  });

  it("sets up keys only when both passphrases match and are long enough", async () => {
    const { a, user } = renderPanel(withStatus({ keysReady: false }));
    await user.type(screen.getByLabelText("Recovery passphrase"), "short");
    await user.type(screen.getByLabelText("Repeat passphrase"), "short");
    await user.click(screen.getByRole("button", { name: "Create keys" }));
    expect(a.setupKeys).not.toHaveBeenCalled();
    expect(screen.getByText(/at least 12 characters/)).toBeTruthy();

    await user.clear(screen.getByLabelText("Recovery passphrase"));
    await user.clear(screen.getByLabelText("Repeat passphrase"));
    await user.type(screen.getByLabelText("Recovery passphrase"), "correct horse battery");
    await user.type(screen.getByLabelText("Repeat passphrase"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Create keys" }));
    expect(a.setupKeys).toHaveBeenCalledWith("correct horse battery");
  });

  it("restores keys on another device", async () => {
    const { a, user } = renderPanel(withStatus({ keysReady: false }));
    await user.click(screen.getByRole("button", { name: "I already use sync on another device" }));
    await user.type(screen.getByLabelText("Recovery passphrase"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Restore keys" }));
    expect(a.restoreKeys).toHaveBeenCalledWith("correct horse battery");
  });

  it("turns sync on for the open wiki", async () => {
    const { a, user } = renderPanel(withStatus({}));
    await user.click(await screen.findByRole("button", { name: "Turn on sync for this wiki" }));
    expect(a.enable).toHaveBeenCalled();
  });

  it("joins a wiki this account already syncs, or uploads this one as new", async () => {
    const a = actions();
    a.listWikis = vi.fn(async () => [
      { id: "w1", createdAt: "2026-12-14T12:00:00Z" },
      { id: "w2", createdAt: "2026-11-02T12:00:00Z" },
    ]);
    const { user } = renderPanel(withStatus({}), a);

    expect(await screen.findByText(/already sync/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Synced wiki created 2 Nov 2026/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Synced wiki created 14 Dec 2026/ }));
    expect(a.join).toHaveBeenCalledWith("w1");
    expect(a.enable).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Upload as a new synced wiki" }));
    expect(a.enable).toHaveBeenCalled();
  });

  it("offers a subscription when sync needs payment", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1" }, { lastError: "payment_required" }));
    expect(screen.getByText(/Sync needs a subscription/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(a.openBilling).toHaveBeenCalledWith("checkout");
  });

  it("shows status for a linked wiki and syncs on demand", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1", pending: 3 }, { lastSyncedAt: Date.now() }));
    expect(screen.getByText("3 changes waiting to upload")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sync now" }));
    expect(a.syncNow).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Manage subscription" }));
    expect(a.openBilling).toHaveBeenCalledWith("portal");
  });

  it("shows an action's error", async () => {
    const a = actions();
    a.enable = vi.fn(async () => {
      throw new Error("network: offline");
    });
    const { user } = renderPanel(withStatus({}), a);
    await user.click(await screen.findByRole("button", { name: "Turn on sync for this wiki" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "network: offline");
  });
});
