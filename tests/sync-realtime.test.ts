// @vitest-environment node
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { watchWiki, type RealtimeClient } from "../src/sync/realtime";

// Stack cases need `npx supabase start` and TIDDLY_SUPABASE_URL.
const SUPABASE_URL = process.env.TIDDLY_SUPABASE_URL;
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const rest = async (token: string, path: string, body: unknown) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: "POST",
    headers: { apikey: ANON_KEY, authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const paidUser = async () => {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "content-type": "application/json" },
    body: JSON.stringify({ email: `rt-${crypto.randomUUID()}@test.local`, password: "password123" }),
  });
  const session = await res.json();
  await fetch(`${SUPABASE_URL}/rest/v1/entitlements`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ user_id: session.user.id, status: "active", current_period_end: "2099-01-01T00:00:00Z" }),
  });
  return session.access_token as string;
};

const clientFor = async (token: string) => {
  const client = createClient(SUPABASE_URL!, ANON_KEY, { auth: { persistSession: false } });
  await client.realtime.setAuth(token);
  return client;
};

const push = (token: string, wikiId: string) =>
  rest(token, "rpc/push_changes", {
    p_wiki_id: wikiId,
    p_device_id: crypto.randomUUID(),
    p_key_version: 1,
    p_tiddler_keys: [`\\x${"11".repeat(32)}`],
    p_payloads: ["\\xaa"],
  });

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

  it.skipIf(!SUPABASE_URL)(
    "hears pushes from other devices; outsiders do not",
    async () => {
      const owner = await paidUser();
      const outsider = await paidUser();
      const wikiId: string = await rest(owner, "rpc/create_wiki", { p_wrapped_key: "\\x01" });

      const heard = vi.fn();
      const ownerClient = await clientFor(owner);
      const outsiderClient = await clientFor(outsider);
      const { stop: stopOwner } = watchWiki(ownerClient, wikiId, heard);
      const outsiderHeard = vi.fn();
      const { stop: stopOutsider } = watchWiki(outsiderClient, wikiId, outsiderHeard);
      await vi.waitFor(() => expect(ownerClient.getChannels()[0]?.state).toBe("joined"), { timeout: 10_000 });

      await push(owner, wikiId);
      await vi.waitFor(() => expect(heard).toHaveBeenCalled(), { timeout: 10_000 });
      expect(outsiderHeard).not.toHaveBeenCalled();

      stopOwner();
      stopOutsider();
      await Promise.all([ownerClient.removeAllChannels(), outsiderClient.removeAllChannels()]);
    },
    30_000,
  );
});
