import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SyncStatus } from "../src/lib/api";
import type { SyncDriverState } from "../src/sync/driver";
import { SyncPanel, type SyncPanelActions } from "../src/sync/SyncPanel";

const base: SyncDriverState = { status: null, syncing: false, lastError: null, lastReport: null, lastSyncedAt: null };
const withStatus = (status: Partial<SyncStatus>, extra: Partial<SyncDriverState> = {}): SyncDriverState => ({
  ...base,
  status: {
    signedIn: true,
    keysReady: true,
    linkedWikiId: null,
    pending: 0,
    nextRoundAt: null,
    queuePosition: null,
    ...status,
  },
  ...extra,
});

const actions = (): SyncPanelActions => ({
  signInWithGoogle: vi.fn(async () => {}),
  setupKeys: vi.fn(async () => "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789"),
  restoreKeys: vi.fn(async () => {}),
  requestLink: vi.fn(async () => "ABCD-EFGH-JKMN"),
  finishLink: vi.fn(async () => false),
  approveLink: vi.fn(async () => {}),
  listDevices: vi.fn(async () => [
    { id: "d-this", kind: "device" as const, createdAt: "2026-12-01T10:00:00Z", thisDevice: true },
    { id: "d-recovery", kind: "recovery" as const, createdAt: "2026-12-01T10:00:00Z", thisDevice: false },
    { id: "d-old", kind: "device" as const, createdAt: "2026-12-05T09:30:00Z", thisDevice: false },
  ]),
  unlinkDevice: vi.fn(async () => {}),
  listInvites: vi.fn(async () => []),
  safetyNumber: vi.fn(async (): Promise<[string, boolean]> => ["05219 71734 28561", false]),
  acceptInvite: vi.fn(async () => {}),
  enable: vi.fn(async () => {}),
  listWikis: vi.fn(async () => []),
  join: vi.fn(async () => {}),
  syncNow: vi.fn(),
  openWeb: vi.fn(async () => {}),
  signOut: vi.fn(async () => {}),
});

const renderPanel = (state: SyncDriverState, a = actions(), web?: { accountWikiId: string | null }) => {
  render(<SyncPanel open onOpenChange={() => {}} state={state} actions={a} web={web} />);
  return { a, user: userEvent.setup() };
};

describe("SyncPanel", () => {
  afterEach(cleanup);

  it("tells a viewer that their changes stay on this device", () => {
    const lastReport = { pushed: 0, pulled: 0, skipped: 0, rejected: 0, viewOnly: true };
    renderPanel(withStatus({ linkedWikiId: "w1", pending: 2 }, { lastReport }));
    expect(screen.getByText("View only: your changes stay on this device.")).toBeTruthy();
    expect(screen.queryByText(/waiting to upload/)).toBeNull();
  });

  it("names the file that sync waits for", () => {
    renderPanel(withStatus({ linkedWikiId: "w1", unreadableFile: "tiddlers/A.tid" }));
    expect(screen.getByText("Sync waits because tiddlers/A.tid cannot be read.")).toBeTruthy();
    expect(screen.getByText("Sync paused")).toBeTruthy();
  });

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

  it("creates keys and shows the recovery key until the user confirms saving it", async () => {
    const a = actions();
    const onOpenChange = vi.fn();
    const view = render(
      <SyncPanel open onOpenChange={onOpenChange} state={withStatus({ keysReady: false })} actions={a} />,
    );
    const user = userEvent.setup();
    expect(screen.queryByLabelText(/passphrase/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create keys" }));
    expect(a.setupKeys).toHaveBeenCalledWith();

    view.rerender(<SyncPanel open onOpenChange={onOpenChange} state={withStatus({ keysReady: true })} actions={a} />);
    expect(screen.getByText("ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "I saved my recovery key" }));
    expect(screen.queryByText("ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789")).toBeNull();
    expect(screen.getByRole("button", { name: "Turn on sync for this wiki" })).toBeTruthy();
  });

  it("copies the recovery key", async () => {
    const { user } = renderPanel(withStatus({ keysReady: false }));
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Create keys" }));
    await user.click(await screen.findByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("links this device by showing a code a linked device approves", async () => {
    const a = actions();
    let approved = false;
    a.finishLink = vi.fn(async () => approved);
    const { user } = renderPanel(withStatus({ keysReady: false }), a);
    await user.click(screen.getByRole("button", { name: "I already use sync on another device" }));
    expect(await screen.findByText("ABCD-EFGH-JKMN")).toBeTruthy();
    expect(screen.getByText(/Waiting for approval/)).toBeTruthy();
    await vi.waitFor(() => expect(a.finishLink).toHaveBeenCalled());
    approved = true;
    await vi.waitFor(() => expect(screen.getByText("This device is linked.")).toBeTruthy(), { timeout: 4000 });
  });

  it("restores keys on another device with the recovery key", async () => {
    const { a, user } = renderPanel(withStatus({ keysReady: false }));
    await user.click(screen.getByRole("button", { name: "I already use sync on another device" }));
    await user.click(screen.getByRole("button", { name: "Use my recovery key instead" }));
    await user.type(screen.getByLabelText("Recovery key"), "abcd efgh jkmn pqrs tvwx yz01 2345 6789");
    await user.click(screen.getByRole("button", { name: "Restore keys" }));
    expect(a.restoreKeys).toHaveBeenCalledWith("abcd efgh jkmn pqrs tvwx yz01 2345 6789");
  });

  it("lists this account's devices and unlinks one after confirming", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1" }));
    expect(await screen.findByText("This device")).toBeTruthy();
    expect(screen.getByText("Recovery key")).toBeTruthy();
    const unlinks = screen.getAllByRole("button", { name: "Unlink" });
    expect(unlinks).toHaveLength(1);
    await user.click(unlinks[0]);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(document.activeElement).toBe(unlinks[0]));
    await user.click(unlinks[0]);
    expect(await screen.findByText(/can no longer read anything written after this/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Unlink device" }));
    expect(a.unlinkDevice).toHaveBeenCalledWith("d-old");
    await vi.waitFor(() => expect(a.listDevices).toHaveBeenCalledTimes(2));
  });

  it("accepts an invite to someone else's wiki", async () => {
    const a = actions();
    a.listInvites = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: "i-1",
          wikiId: "w9",
          role: "editor",
          invitedByEmail: "olive@example.com",
          invitedBy: "u-olive",
          accepted: false,
        },
      ])
      .mockResolvedValue([
        {
          id: "i-1",
          wikiId: "w9",
          role: "editor",
          invitedByEmail: "olive@example.com",
          invitedBy: "u-olive",
          accepted: true,
        },
      ]);
    const { user } = renderPanel(withStatus({}), a);

    const invite = (await screen.findByText(/olive@example.com invited you to edit/)).closest("li")!;
    await user.click(within(invite).getByRole("button", { name: "Accept" }));
    expect(a.acceptInvite).toHaveBeenCalledWith("i-1");
    expect(await screen.findByText(/Accepted. The wiki appears here once olive@example.com adds you/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(await screen.findByText("05219 71734 28561")).toBeTruthy();
    expect(screen.getByText(/Read this number to the person who invited you/)).toBeTruthy();
    expect(a.safetyNumber).toHaveBeenCalledWith("u-olive");
  });

  it("shows an accepted invite without a number when the account cannot be read", async () => {
    const a = actions();
    const invite = { wikiId: "w9", role: "editor" as const, accepted: true };
    a.listInvites = vi.fn(async () => [
      { ...invite, id: "i-1", invitedByEmail: "olive@example.com", invitedBy: "u-olive" },
      { ...invite, id: "i-2", invitedByEmail: "nils@example.com", invitedBy: null },
    ]);
    a.safetyNumber = vi.fn(async () => {
      throw new Error("account u-olive has no identity");
    });
    renderPanel(withStatus({}), a);

    expect(await screen.findByText(/once nils@example.com adds you/)).toBeTruthy();
    await vi.waitFor(() => expect(a.safetyNumber).toHaveBeenCalledOnce());
    expect(screen.queryByText(/Read this number/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/has no identity/)).toBeNull();
  });

  it("says why an accepted invite has no number", async () => {
    const a = actions();
    const invite = { wikiId: "w9", role: "editor" as const, accepted: true, id: "i-1" };
    a.listInvites = vi.fn(async () => [{ ...invite, invitedByEmail: "olive@example.com", invitedBy: "u-olive" }]);
    a.safetyNumber = vi.fn(async () => {
      throw new Error("Could not reach the sync server.");
    });
    renderPanel(withStatus({}), a);

    expect((await screen.findByText("Could not reach the sync server.")).className).toContain("text-xs");
  });

  it("approves a new device with the code it shows", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1" }));
    await user.click(screen.getByRole("button", { name: "Link a new device" }));
    await user.type(screen.getByLabelText("Code shown on the new device"), "abcd efgh jkmn");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(a.approveLink).toHaveBeenCalledWith("abcd efgh jkmn");
    expect(await screen.findByText("Device linked. It can now sync your wikis.")).toBeTruthy();
  });

  it("says nothing when you say no to linking in the app's own dialog", async () => {
    const a = actions();
    a.approveLink = vi.fn(() => Promise.reject(new Error("declined: you did not confirm")));
    const { user } = renderPanel(withStatus({ linkedWikiId: "w1" }), a);
    await user.click(screen.getByRole("button", { name: "Link a new device" }));
    await user.type(screen.getByLabelText("Code shown on the new device"), "abcd efgh jkmn");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(a.approveLink).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Device linked. It can now sync your wikis.")).toBeNull();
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

  it("saves a browser wiki as a new wiki, never into one the account already has", async () => {
    const a = actions();
    a.listWikis = vi.fn(async () => [{ id: "w1", createdAt: "2026-12-14T12:00:00Z" }]);
    const { user } = renderPanel(withStatus({}), a, { accountWikiId: null });

    expect(screen.getByRole("dialog", { name: "Save to account" })).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Open a wiki from your account" }));
    expect(a.openWeb).toHaveBeenCalledWith("dashboard");
    expect(screen.queryByText(/Synced wiki created/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save this wiki to your account" }));
    expect(a.enable).toHaveBeenCalledOnce();
    expect(a.join).not.toHaveBeenCalled();
  });

  it("says that it saves only after the user asked for it, not while the devices load", async () => {
    const a = actions();
    a.listDevices = vi.fn(() => new Promise<never>(() => {}));
    renderPanel(withStatus({}), a, { accountWikiId: null });
    expect(await screen.findByRole("button", { name: "Save this wiki to your account" })).toBeTruthy();
    expect(a.listDevices).toHaveBeenCalledOnce();
    expect(screen.queryByText("Saving…")).toBeNull();
  });

  it("asks for no invites on the web, where they are not supported yet", async () => {
    const { a } = renderPanel(withStatus({ linkedWikiId: "w1" }), actions(), { accountWikiId: "w1" });
    expect(await screen.findByText("This device")).toBeTruthy();
    expect(a.listInvites).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("connects an account wiki instead of saving it as a new one", async () => {
    const { a, user } = renderPanel(withStatus({}), actions(), { accountWikiId: "w1" });
    expect(screen.queryByRole("button", { name: "Save this wiki to your account" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Connect to account" }));
    expect(a.join).toHaveBeenCalledWith("w1");
    expect(a.enable).not.toHaveBeenCalled();
  });

  it("offers a subscription when sync needs payment", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1" }, { lastError: "payment_required" }));
    expect(screen.getByText(/Sync needs a subscription/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(a.openWeb).toHaveBeenCalledWith("pricing");
  });

  it("shows status for a linked wiki and syncs on demand", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1", pending: 3 }, { lastSyncedAt: Date.now() }));
    expect(screen.getByText("3 changes waiting to upload")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sync now" }));
    expect(a.syncNow).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Manage billing" }));
    expect(a.openWeb).toHaveBeenCalledWith("account");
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

  it("shows the next free sync round and the wiki's place in line", async () => {
    const next = new Date(Date.now() + 40 * 60_000);
    const { a, user } = renderPanel(
      withStatus(
        { linkedWikiId: "w1", pending: 2, nextRoundAt: next.toISOString(), queuePosition: 2 },
        { lastError: "rate_limited" },
      ),
    );
    expect(screen.getByText("Waiting for the next free sync")).toBeTruthy();
    const time = next.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(
      screen.getByText(`Free sync runs once an hour. 2 changes wait for ${time}; this wiki is 2nd in line.`),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Upgrade for instant sync" }));
    expect(a.openWeb).toHaveBeenCalledWith("pricing");
  });

  it("offers an upgrade when free storage is full", async () => {
    const { a, user } = renderPanel(withStatus({ linkedWikiId: "w1" }, { lastError: "quota_exceeded" }));
    expect(screen.getByText("Free sync storage is full")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Upgrade" }));
    expect(a.openWeb).toHaveBeenCalledWith("pricing");
  });

  it("offers an upgrade when the free plan already syncs two wikis", async () => {
    const { a, user } = renderPanel(withStatus({}, { lastError: "wiki_limit" }));
    expect(screen.getByText("The free plan syncs 2 wikis")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Upgrade" }));
    expect(a.openWeb).toHaveBeenCalledWith("pricing");
  });
});
