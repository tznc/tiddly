// Which wiki the web app opens. /web/ opens the browser's unsaved
// wiki; /web/?wiki=local-<uuid> opens another wiki kept in this browser
// (browser-wikis.ts); /web/?wiki=<id> or ?wiki=<owner>/<slug> opens a wiki
// from the account. Each wiki keeps its own records in IndexedDB (wiki-storage.ts);
// the device keys are shared, as they belong to this browser, not a wiki.

export const UNSAVED = "unsaved";
/** The id prefix of a wiki made with New wiki…, kept only in this browser. */
export const BROWSER_WIKI_PREFIX = "local-";

/** A wiki kept only in this browser, not in an account. */
export const isBrowserWiki = (wiki: string) => wiki === UNSAVED || wiki.startsWith(BROWSER_WIKI_PREFIX);

/** The wiki this page opened; entry.tsx sets it before the core starts. */
export const openedWiki = { id: UNSAVED };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL = /^local-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OWNER_SLUG = /^[a-z0-9_-]+\/[a-z0-9]+(-[a-z0-9]+)*$/i;

type Row = { wiki_id: string; slug: string; name: string | null; owner_username: string | null };

/** Whether an opened wiki comes from the account; the others are kept only in this browser. */
export const isAccountWiki = (wiki: string) => UUID.test(wiki);

/** The part of the Supabase client this module uses. */
export type WikiClient = {
  rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** The `?wiki=` value, if it names a wiki. */
export const wikiParam = (search: string) => {
  const wiki = new URLSearchParams(search).get("wiki");
  return wiki && (UUID.test(wiki) || LOCAL.test(wiki) || OWNER_SLUG.test(wiki)) ? wiki : null;
};

/** Why a wiki from the account cannot open (wiki-link.ts says so to the user). */
export class OpenWikiError extends Error {
  constructor(
    readonly reason: "signed-out" | "no-access" | "unreachable",
    message: string,
  ) {
    super(message);
  }
}

/** PostgREST's answer without a valid session: no right to call my_wikis, or a bad token. */
const signedOut = (error: unknown) => /^(42501|PGRST3\d\d)$/.test((error as { code?: string }).code ?? "");

const myWikis = async (client: WikiClient) => {
  const { data, error } = await client.rpc("my_wikis");
  if (error) throw error;
  return data as Row[];
};

/** The wiki to open: `UNSAVED`, a browser wiki's id, or the account wiki's id. */
export const resolveWiki = async (param: string | null, client: WikiClient | null) => {
  if (!param) return UNSAVED;
  if (LOCAL.test(param)) return param.toLowerCase();
  if (!client) throw new OpenWikiError("signed-out", `Sign in to open ${param}.`);
  const wikis = await myWikis(client).catch((error: unknown) => {
    throw new OpenWikiError(signedOut(error) ? "signed-out" : "unreachable", `Could not look up ${param}.`);
  });
  const row = wikis.find(
    (wiki) => wiki.wiki_id === param.toLowerCase() || `${wiki.owner_username}/${wiki.slug}` === param,
  );
  if (!row) throw new OpenWikiError("no-access", `${param} is not one of your wikis.`);
  return row.wiki_id;
};

type Record = "files" | "secrets" | "approval" | "db";

/** The IndexedDB key of a wiki's record. The unsaved wiki keeps the keys
 * it used before there were account wikis. */
export const storageKey = (wiki: string, record: Record) =>
  wiki === UNSAVED || record === "secrets" ? record : `${wiki}/${record}`;

export type Storage = {
  get: (key: string) => Promise<unknown>;
  put: (key: string, value: unknown) => Promise<void>;
  remove: (key: string) => Promise<void>;
  /** Whether there is a record, without reading it. */
  has?: (key: string) => Promise<boolean>;
};

/** A split wiki takes a while to read, so ask without reading it. */
export const isSaved = async (storage: Pick<Storage, "get" | "has">, key: string) =>
  storage.has ? storage.has(key) : (await storage.get(key)) !== undefined;

const RECORDS = ["files", "approval", "db"] as const;

/** After Save to account: the browser wiki `from` becomes the account wiki `id`.
 * Nothing is removed until every record is copied, so a full store loses nothing. */
export const moveBrowserWiki = async (storage: Storage, from: string, id: string) => {
  for (const record of RECORDS) {
    const value = await storage.get(storageKey(from, record));
    if (value !== undefined) await storage.put(storageKey(id, record), value);
  }
  await deleteWiki(storage, from);
};

/** Removes a wiki's records from this browser. The device keys are every wiki's, so they stay. */
export const deleteWiki = async (storage: Pick<Storage, "remove">, id: string) => {
  for (const record of RECORDS) await storage.remove(storageKey(id, record));
};

/** Where the web app opens the wiki `param` names: its id, or <owner>/<slug>. */
export const wikiUrl = (param: string) => `${import.meta.env.BASE_URL}?wiki=${param}`;

const rowUrl = (row: Row) => wikiUrl(row.owner_username ? `${row.owner_username}/${row.slug}` : row.wiki_id);

/** Where the web app opens the account wiki `id`. */
export const accountWikiUrl = async (id: string, client: WikiClient) => {
  const row = (await myWikis(client).catch(() => [])).find((wiki) => wiki.wiki_id === id);
  return row ? rowUrl(row) : wikiUrl(id);
};

export type AccountWiki = { id: string; name: string; url: string };

/** The wikis of the signed-in account, by name. */
export const accountWikis = async (client: WikiClient): Promise<AccountWiki[]> =>
  (await myWikis(client))
    .map((row) => ({ id: row.wiki_id, name: row.name ?? row.slug, url: rowUrl(row) }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** After Save to account: the worker moves the wiki's records (`move`), the
 * wiki leaves this browser's list (`forget`), and the page reopens on the
 * account wiki's address (`go`). */
export const switchToAccountWiki = async (
  id: string,
  { move, forget, go }: { move: (id: string) => Promise<void>; forget: () => void; go: (url: string) => void },
  client: WikiClient,
) => {
  await move(id);
  forget();
  go(await accountWikiUrl(id, client));
};

type Status = {
  signedIn: boolean;
  keysReady: boolean;
  linkedWikiId: string | null;
};

/** An account wiki opened in this browser for the first time is joined once
 * the user is signed in with keys; its tiddlers then arrive by sync. */
export const shouldJoin = (wiki: string, status: Status | null) =>
  !isBrowserWiki(wiki) && !!status?.signedIn && status.keysReady && status.linkedWikiId === null;
