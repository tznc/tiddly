import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PresenceOptions } from "../src/sync/realtime";

let focusWindow = () => {};
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_event: string, handler: () => void) => {
    focusWindow = handler;
    return () => {};
  }),
}));
vi.mock("../src/sync/auth", () => ({ supabase: {}, supabaseConfig: {}, connectAuth: () => () => {} }));
const retrack = vi.fn();
const stop = vi.fn<() => Promise<unknown>>(async () => "ok");
const watchWiki = vi.fn((..._args: unknown[]) => ({ stop, retrack }));
vi.mock("../src/sync/realtime", () => ({ watchWiki: (...args: unknown[]) => watchWiki(...args) }));
const api = {
  syncStatus: vi.fn(async () => ({ signedIn: true, keysReady: true, linkedWikiId: "w1", pending: 0 })),
  syncNow: vi.fn(async () => ({ pushed: 0, pulled: 0 })),
  syncErrorCode: () => "network",
  collabSealPresence: vi.fn(async (presence: string) => `sealed:${presence}`),
  collabOpenPresence: vi.fn(async (sealed: string) => {
    if (sealed === "bad") throw new Error("corrupt: presence is out of date");
    return { userId: "u-gina", deviceId: "d-gina", atMs: 1, state: '{"editing":"Plan"}' };
  }),
};
vi.mock("../src/lib/api", () => api);

const { SyncProvider, useSync } = await import("../src/sync/SyncProvider");

const presenceOptions = async () => {
  await vi.waitFor(() => expect(watchWiki).toHaveBeenCalled());
  const [, wikiId, , presence] = watchWiki.mock.calls.at(-1)!;
  expect(wikiId).toBe("w1");
  return presence as PresenceOptions;
};

describe("SyncProvider presence", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  const provider = (onPeers: (peers: unknown[]) => void = () => {}) => (
    <SyncProvider wikiId="local" onPulled={() => {}} onPeers={onPeers}>
      <iframe aria-label="TiddlyWiki" />
    </SyncProvider>
  );

  it("seals what the wiki iframe, and no other frame, says this window edits", async () => {
    render(
      <SyncProvider wikiId="local" onPulled={() => {}} onPeers={() => {}}>
        <iframe aria-label="TiddlyWiki" />
        <iframe aria-label="Plugin preview" />
      </SyncProvider>,
    );
    const say = (source: Window | null, editing: string) =>
      act(async () => {
        const data = { type: "tiddly:presence-state", editing };
        window.dispatchEvent(new MessageEvent("message", { data, source }));
      });
    const frame = (label: string) => screen.getByLabelText<HTMLIFrameElement>(label).contentWindow;
    const presence = await presenceOptions();
    expect(await presence.seal()).toBe('sealed:{"editing":null}');

    await say(frame("Plugin preview"), "Forged");
    await say(null, "Forged");
    expect(retrack).not.toHaveBeenCalled();
    expect(await presence.seal()).toBe('sealed:{"editing":null}');

    await say(frame("TiddlyWiki"), "Plan");
    expect(retrack).toHaveBeenCalledOnce();
    expect(await presence.seal()).toBe('sealed:{"editing":"Plan"}');
  });

  it("opens peers' presence and hands them to the wiki", async () => {
    const onPeers = vi.fn();
    render(
      <SyncProvider wikiId="local" onPulled={() => {}} onPeers={onPeers}>
        {null}
      </SyncProvider>,
    );
    const presence = await presenceOptions();
    expect(await presence.open("ok")).toEqual({ userId: "u-gina", deviceId: "d-gina", state: '{"editing":"Plan"}' });
    expect(await presence.open("bad")).toBeNull();

    const peers = [{ key: "k", userId: "u-gina", deviceId: "d-gina", state: '{"editing":"Plan"}' }];
    presence.onPeers(peers);
    expect(onPeers).toHaveBeenCalledWith(peers);
  });

  it("does not share presence while Collaboration is off, and starts once it is on", async () => {
    localStorage.setItem("tiddly.featurePreview.collab", "false");
    const view = render(provider());
    await vi.waitFor(() => expect(watchWiki).toHaveBeenCalled());
    expect(watchWiki.mock.calls[0][3]).toBeUndefined();

    let left = () => {};
    stop.mockReturnValueOnce(new Promise<void>((resolve) => (left = resolve)));
    localStorage.setItem("tiddly.featurePreview.collab", "true");
    view.rerender(provider());
    await act(async () => {});
    expect(stop).toHaveBeenCalledOnce();
    expect(watchWiki).toHaveBeenCalledOnce();
    await act(async () => left());
    expect(watchWiki).toHaveBeenCalledTimes(2);
    expect(watchWiki.mock.calls[1][3]).toBeDefined();
  });

  it("stops watching once signed out", async () => {
    render(provider());
    await presenceOptions();
    api.syncStatus.mockResolvedValueOnce({ signedIn: false, keysReady: false, linkedWikiId: "w1", pending: 0 });
    await act(async () => focusWindow());
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(watchWiki).toHaveBeenCalledOnce();
  });

  it("sends the last peers again when the wiki iframe asks for them", async () => {
    const onPeers = vi.fn();
    render(provider(onPeers));
    const presence = await presenceOptions();
    const peers = [{ key: "k", userId: "u-gina", deviceId: "d-gina", state: "{}" }];
    presence.onPeers(peers);
    onPeers.mockClear();

    const source = screen.getByLabelText<HTMLIFrameElement>("TiddlyWiki").contentWindow;
    const data = { type: "tiddly:presence-request" };
    await act(async () => void window.dispatchEvent(new MessageEvent("message", { data, source })));
    expect(onPeers).toHaveBeenCalledExactlyOnceWith(peers);
  });
});

describe("SyncProvider view-only", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  const shown = (children?: ReactNode) => {
    const view = render(
      <SyncProvider wikiId="local" onPulled={() => {}} onPeers={() => {}}>
        <iframe aria-label="TiddlyWiki" />
        {children}
      </SyncProvider>,
    );
    const frame = screen.getByLabelText<HTMLIFrameElement>("TiddlyWiki").contentWindow!;
    const posted = vi.spyOn(frame, "postMessage");
    const ask = () =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tiddly:view-only-request" },
          source: frame,
        }),
      );
    const answer = () => {
      ask();
      return posted.mock.calls.at(-1)?.[0];
    };
    return { view, answer };
  };

  it("tells the wiki a viewer's role, and remembers it while offline", async () => {
    api.syncNow.mockResolvedValueOnce({
      pushed: 0,
      pulled: 0,
      viewOnly: true,
    } as never);
    const first = shown();
    await vi.waitFor(() =>
      expect(first.answer()).toEqual({
        type: "tiddly:view-only",
        viewOnly: true,
      }),
    );
    first.view.unmount();

    api.syncNow.mockRejectedValueOnce(new Error("network: offline"));
    const offline = shown();
    expect(offline.answer()).toEqual({
      type: "tiddly:view-only",
      viewOnly: true,
    });
  });

  it("keeps the last known role when a round cannot read it, and forgets it after a sign-out", async () => {
    localStorage.setItem("tiddly:view-only:local", "true");
    api.syncNow.mockResolvedValueOnce({ pushed: 0, pulled: 0, viewOnly: null } as never);
    let sync: ReturnType<typeof useSync> = null;
    const Probe = () => {
      sync = useSync();
      return null;
    };
    const { answer } = shown(<Probe />);
    await vi.waitFor(() => expect(sync?.state.lastReport?.viewOnly).toBeNull());
    expect(answer()).toEqual({ type: "tiddly:view-only", viewOnly: true });

    act(() => sync!.forgetRole());
    expect(answer()).toEqual({ type: "tiddly:view-only", viewOnly: false });
  });

  it("leaves a wiki that is not shared editable", async () => {
    localStorage.setItem("tiddly:view-only:local", "true");
    api.syncStatus.mockResolvedValue({
      signedIn: true,
      keysReady: true,
      linkedWikiId: null,
      pending: 0,
    } as never);
    const { answer } = shown();
    await vi.waitFor(() => expect(answer()).toEqual({ type: "tiddly:view-only", viewOnly: false }));
  });
});
