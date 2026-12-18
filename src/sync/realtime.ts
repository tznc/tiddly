import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

export type RealtimeClient = Pick<SupabaseClient, "channel" | "removeChannel">;

/** Another device on the wiki, as its sealed presence opened. */
export interface PresencePeer {
  /** The device's presence key on the channel. */
  key: string;
  userId: string;
  deviceId: string;
  /** The JSON the device sealed. */
  state: string;
}

export interface PresenceOptions {
  /** This window's presence key; unique per device and window. */
  key: string;
  /** Seals this device's current state (`collab_seal_presence`). */
  seal: () => Promise<string>;
  /** Opens a sealed state; `null` when it does not check out. */
  open: (sealed: string) => Promise<Omit<PresencePeer, "key"> | null>;
  onPeers: (peers: PresencePeer[]) => void;
  /** How often to track again, so receivers see a fresh timestamp. */
  refreshMs?: number;
}

/** Tracked again well inside the 2-minute window receivers accept. */
const REFRESH_MS = 60_000;

/**
 * Calls `onChange` whenever another device pushes to the wiki. The server
 * broadcasts on the private topic `wiki:<id>` (see the sync_realtime
 * migration), and only paid members can join it. With `presence`, also
 * tracks this device's sealed state there and reports the other devices'.
 * The client keeps one channel per topic, so both share it.
 */
export const watchWiki = (client: RealtimeClient, wikiId: string, onChange: () => void, presence?: PresenceOptions) => {
  const config = presence ? { private: true, presence: { key: presence.key } } : { private: true };
  const channel = client.channel(`wiki:${wikiId}`, { config }).on("broadcast", { event: "changes" }, () => onChange());
  if (!presence) {
    channel.subscribe();
    return { stop: () => void client.removeChannel(channel), retrack: () => {} };
  }

  let stopped = false;
  let generation = 0;
  const track = async () => {
    try {
      const sealed = await presence.seal();
      if (!stopped) await channel.track({ p: sealed });
    } catch (error) {
      console.warn("[tiddly] presence: could not track", error);
    }
  };
  const report = async () => {
    const current = ++generation;
    const state = (channel as RealtimeChannel).presenceState<{ p: string }>();
    const peers: PresencePeer[] = [];
    for (const [key, entries] of Object.entries(state)) {
      const sealed = entries.at(-1)?.p;
      if (key === presence.key || !sealed) continue;
      const peer = await presence.open(sealed).catch(() => null);
      if (peer) peers.push({ key, ...peer });
    }
    if (!stopped && current === generation) presence.onPeers(peers);
  };

  channel.on("presence", { event: "sync" }, () => void report());
  channel.subscribe((status: string) => {
    if (status === "SUBSCRIBED") void track();
  });
  const timer = setInterval(() => void track(), presence.refreshMs ?? REFRESH_MS);
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
      void client.removeChannel(channel);
    },
    retrack: () => void track(),
  };
};
