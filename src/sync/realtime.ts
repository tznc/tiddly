import type { SupabaseClient } from "@supabase/supabase-js";

export type RealtimeClient = Pick<SupabaseClient, "channel" | "removeChannel">;

/**
 * Calls `onChange` whenever another device pushes to the wiki. The server
 * broadcasts on the private topic `wiki:<id>` (see the sync_realtime
 * migration), and only paid members can join it. Returns a stop function.
 */
export const watchWiki = (
  client: RealtimeClient,
  wikiId: string,
  onChange: () => void,
) => {
  const channel = client
    .channel(`wiki:${wikiId}`, { config: { private: true } })
    .on("broadcast", { event: "changes" }, () => onChange())
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
};
