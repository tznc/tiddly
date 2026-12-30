import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncStatus } from "../src/lib/api";
import type { SyncDriverState } from "../src/sync/driver";

const { auth, sync } = vi.hoisted(() => ({
  auth: { change: (_event: string, _session: object | null) => {} },
  sync: { state: {} as object },
}));
vi.mock("../src/sync/auth", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (change: typeof auth.change) => {
        auth.change = change;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
  },
}));
vi.mock("../src/sync/SyncProvider", () => ({ useSync: () => ({ state: sync.state, driver: {} }) }));

import { SaveToAccount, saveState } from "../src/sync/SaveToAccountBanner";

const synced = (status: Partial<SyncStatus> = {}, rest: Partial<SyncDriverState> = {}): SyncDriverState => ({
  status: {
    signedIn: true,
    keysReady: true,
    linkedWikiId: "w-1",
    pending: 0,
    nextRoundAt: null,
    queuePosition: null,
    ...status,
  },
  syncing: false,
  lastError: null,
  lastReport: null,
  lastSyncedAt: 1,
  ...rest,
});

describe("saveState", () => {
  it("says a browser wiki is saved and offers to save it to an account", () => {
    expect(saveState(synced({ linkedWikiId: null }))).toEqual({
      status: "Saved in this browser",
      action: "Save to account",
    });
  });

  it("asks to connect to open an account wiki", () => {
    expect(saveState(synced({ linkedWikiId: null }), true)).toEqual({
      status: "Not connected yet",
      action: "Connect to account",
    });
  });

  it("is hidden until the sync status is known", () => {
    expect(saveState({ ...synced(), status: null })).toBeNull();
  });

  it("asks a linked wiki's user to sign in, or to set up this browser's keys", () => {
    expect(saveState(synced({ signedIn: false, keysReady: false }))).toEqual({
      status: "Signed out",
      action: "Sign in",
    });
    expect(saveState(synced({ keysReady: false }))).toEqual({ status: "Not syncing", action: "Set up sync" });
  });

  it.each([
    ["Synced", "synced", synced()],
    ["Synced", "synced", synced({}, { syncing: true })],
    ["Syncing…", "syncing", synced({}, { syncing: true, lastSyncedAt: null })],
    ["Syncing…", "syncing", synced({ pending: 2 }, { syncing: true })],
    ["Waiting to sync", "syncing", synced({ pending: 2 })],
    ["Waiting to sync", "syncing", synced({ pending: 2 }, { lastError: "rate_limited" })],
    ["Offline", "stopped", synced({}, { lastError: "network" })],
    ["Sync paused", "stopped", synced({}, { lastError: "payment_required" })],
    ["Sync paused", "stopped", synced({ unreadableFile: "a.tid" })],
  ])("says %s with the %s icon", (status, icon, state) => {
    expect(saveState(state)).toEqual({ status, icon });
  });
});

describe("SaveToAccount", () => {
  beforeEach(() => vi.stubEnv("MODE", "web"));
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it("does not say Signed out while the saved session is still being read", () => {
    const postMessage = vi.fn();
    const frame = { current: { contentWindow: { postMessage } } as unknown as HTMLIFrameElement };
    const shows = (state: object | null) =>
      expect(postMessage).toHaveBeenLastCalledWith({ type: "tiddly:save-state", state }, "*");
    sync.state = synced({ signedIn: false, keysReady: false });
    const view = render(<SaveToAccount frame={frame} />);
    shows(null);

    act(() => auth.change("INITIAL_SESSION", {}));
    sync.state = synced();
    view.rerender(<SaveToAccount frame={frame} />);
    shows({ status: "Synced", icon: "synced" });

    sync.state = synced({ signedIn: false, keysReady: false });
    view.rerender(<SaveToAccount frame={frame} />);
    act(() => auth.change("SIGNED_OUT", null));
    shows({ status: "Signed out", action: "Sign in" });
  });
});
