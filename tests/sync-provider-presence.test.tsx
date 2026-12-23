import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PresenceOptions } from "../src/sync/realtime";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../src/sync/auth", () => ({ supabase: {}, supabaseConfig: {}, connectAuth: () => () => {} }));
const retrack = vi.fn();
const watchWiki = vi.fn((..._args: unknown[]) => ({ stop: vi.fn(), retrack }));
vi.mock("../src/sync/realtime", () => ({ watchWiki: (...args: unknown[]) => watchWiki(...args) }));
const api = {
  syncStatus: vi.fn(async () => ({ signedIn: true, keysReady: true, linkedWikiId: "w1", pending: 0 })),
  syncNow: vi.fn(async () => ({ pushed: 0, pulled: 0 })),
  collabSealPresence: vi.fn(async (presence: string) => `sealed:${presence}`),
  collabOpenPresence: vi.fn(async (sealed: string) => {
    if (sealed === "bad") throw new Error("corrupt: presence is out of date");
    return { userId: "u-gina", deviceId: "d-gina", atMs: 1, state: '{"editing":"Plan"}' };
  }),
};
vi.mock("../src/lib/api", () => api);

const { SyncProvider } = await import("../src/sync/SyncProvider");

const presenceOptions = async () => {
  await vi.waitFor(() => expect(watchWiki).toHaveBeenCalled());
  const [, wikiId, , presence] = watchWiki.mock.calls.at(-1)!;
  expect(wikiId).toBe("w1");
  return presence as PresenceOptions;
};

describe("SyncProvider presence", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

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
});
