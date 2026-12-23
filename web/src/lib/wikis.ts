/**
 * The signed-in user's synced wikis for the dashboard, from the my_wikis RPC.
 * Each wiki opens in the desktop app (tiddly://wiki/<id>) or in the web app
 * at /<owner>/<slug>.
 */

type Result = { data: unknown; error: unknown };

/** The part of the Supabase client this module uses. */
export interface WikiClient {
  rpc: (name: string) => PromiseLike<Result>;
}

export interface SyncedWiki {
  id: string;
  name: string;
  role: "owner" | "editor" | "viewer";
  /** The owner's username. Null until the owner picks one. */
  owner: string | null;
  /** The last synced change. Null when nothing has synced yet. */
  lastChangeAt: Date | null;
  appUrl: string;
  /** Null when the owner has no username, so the wiki has no web address. */
  webUrl: string | null;
}

interface Row {
  wiki_id: string;
  slug: string;
  name: string | null;
  role: SyncedWiki["role"];
  owner_username: string | null;
  last_change_at: string | null;
}

const toWiki = (row: Row): SyncedWiki => ({
  id: row.wiki_id,
  name: row.name ?? row.slug,
  role: row.role,
  owner: row.owner_username,
  lastChangeAt: row.last_change_at ? new Date(row.last_change_at) : null,
  appUrl: `tiddly://wiki/${row.wiki_id}`,
  webUrl: row.owner_username ? `/app/?wiki=${row.owner_username}/${row.slug}` : null,
});

const time = (wiki: SyncedWiki) => wiki.lastChangeAt?.getTime() ?? -Infinity;

export const loadWikis = async (client: WikiClient): Promise<SyncedWiki[]> => {
  const { data, error } = await client.rpc("my_wikis");
  if (error) throw new Error((error as { message?: string }).message ?? "could not load your wikis");
  return ((data ?? []) as Row[]).map(toWiki).sort((a, b) => time(b) - time(a));
};
