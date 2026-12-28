// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { watchWiki, type RealtimeClient } from "../src/sync/realtime";

describe("watchWiki", () => {
  it("joins the wiki's private topic and leaves it on stop", () => {
    const channel = { on: vi.fn(), subscribe: vi.fn() };
    channel.on.mockReturnValue(channel);
    channel.subscribe.mockReturnValue(channel);
    const client = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => "ok") };

    const { stop } = watchWiki(client as unknown as RealtimeClient, "w1", () => {});
    expect(client.channel).toHaveBeenCalledWith("wiki:w1", { config: { private: true } });
    expect(channel.on).toHaveBeenCalledWith("broadcast", { event: "changes" }, expect.any(Function));
    stop();
    expect(client.removeChannel).toHaveBeenCalledWith(channel);
  });

  describe("presence", () => {
    type Handler = (...args: unknown[]) => void;
    const fakeChannel = () => {
      const handlers: Record<string, Handler> = {};
      const channel = {
        state: {} as Record<string, { p: string }[]>,
        on: vi.fn((type: string, filter: { event: string }, cb: Handler) => {
          handlers[`${type}:${filter.event}`] = cb;
          return channel;
        }),
        subscribe: vi.fn((cb?: (status: string) => void) => {
          cb?.("SUBSCRIBED");
          return channel;
        }),
        track: vi.fn(async () => "ok"),
        presenceState: vi.fn(() => channel.state),
        emitSync: () => handlers["presence:sync"]?.(),
      };
      const client = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => "ok") };
      return { channel, client: client as unknown as RealtimeClient, raw: client };
    };
    const options = () => ({
      key: "me",
      seal: vi.fn(async () => "sealed-me"),
      open: vi.fn(async (sealed: string) =>
        sealed === "bad" ? null : { userId: `u-${sealed}`, deviceId: `d-${sealed}`, state: `{"editing":"${sealed}"}` },
      ),
      onPeers: vi.fn(),
    });

    it("joins with a presence key and tracks this device's sealed state", async () => {
      const { channel, raw, client } = fakeChannel();
      const presence = options();
      watchWiki(client, "w1", () => {}, presence);
      expect(raw.channel).toHaveBeenCalledWith("wiki:w1", { config: { private: true, presence: { key: "me" } } });
      await vi.waitFor(() => expect(channel.track).toHaveBeenCalledWith({ p: "sealed-me" }));
    });

    it("reports other devices whose presence opens, not this one", async () => {
      const { channel, client } = fakeChannel();
      const presence = options();
      watchWiki(client, "w1", () => {}, presence);
      channel.state = { me: [{ p: "sealed-me" }], k1: [{ p: "old" }, { p: "gina" }], k2: [{ p: "bad" }] };
      channel.emitSync();
      await vi.waitFor(() =>
        expect(presence.onPeers).toHaveBeenLastCalledWith([
          { key: "k1", userId: "u-gina", deviceId: "d-gina", state: '{"editing":"gina"}' },
        ]),
      );
      expect(presence.open).not.toHaveBeenCalledWith("sealed-me");
    });

    it("reports nobody when the connection is lost or on stop, and ignores late opens and the close after stop", async () => {
      const { channel, client } = fakeChannel();
      let status: (status: string) => void = () => {};
      channel.subscribe.mockImplementation((cb) => {
        status = cb!;
        return channel;
      });
      const presence = options();
      const { stop } = watchWiki(client, "w1", () => {}, presence);
      status("SUBSCRIBED");
      channel.state = { k1: [{ p: "gina" }] };

      for (const lost of ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]) {
        channel.emitSync();
        await vi.waitFor(() => expect(presence.onPeers).toHaveBeenLastCalledWith([expect.anything()]));
        status(lost);
        expect(presence.onPeers).toHaveBeenLastCalledWith([]);
      }

      channel.emitSync();
      status("CHANNEL_ERROR");
      presence.onPeers.mockClear();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(presence.onPeers).not.toHaveBeenCalled();

      stop();
      expect(presence.onPeers).toHaveBeenCalledExactlyOnceWith([]);
      status("CLOSED");
      expect(presence.onPeers).toHaveBeenCalledOnce();
    });

    it("tracks again on demand and on a timer, and stops the timer on stop", async () => {
      vi.useFakeTimers();
      try {
        const { channel, client } = fakeChannel();
        const presence = { ...options(), refreshMs: 1000 };
        const { retrack, stop } = watchWiki(client, "w1", () => {}, presence);
        await vi.advanceTimersByTimeAsync(0);
        expect(channel.track).toHaveBeenCalledTimes(1);
        retrack();
        await vi.advanceTimersByTimeAsync(0);
        expect(channel.track).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1000);
        expect(channel.track).toHaveBeenCalledTimes(3);
        stop();
        await vi.advanceTimersByTimeAsync(5000);
        expect(channel.track).toHaveBeenCalledTimes(3);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
