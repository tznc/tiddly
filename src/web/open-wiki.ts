// Which wiki the web app opens. /try and /app/ open the browser's unsaved
// wiki; /app/?wiki=<id> or ?wiki=<owner>/<slug> opens a wiki from the
// account. Each wiki keeps its own records in IndexedDB (wiki-storage.ts);
// the device keys are shared, as they belong to this browser, not a wiki.

export const UNSAVED = "unsaved";

/** The wiki this page opened; entry.tsx sets it before the core starts. */
export const openedWiki = { id: UNSAVED };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OWNER_SLUG = /^[a-z0-9_-]+\/[a-z0-9]+(-[a-z0-9]+)*$/i;

type Row = { wiki_id: string; slug: string; owner_username: string | null };

/** Whether an opened wiki comes from the account; the others are kept only in this browser. */
export const isAccountWiki = (wiki: string) => UUID.test(wiki);

/** The part of the Supabase client this module uses. */
export type WikiClient = {
  rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** The `?wiki=` value, if it names a wiki. */
export const wikiParam = (search: string) => {
  const wiki = new URLSearchParams(search).get("wiki");
  return wiki && (UUID.test(wiki) || OWNER_SLUG.test(wiki)) ? wiki : null;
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

/** The wiki to open: `UNSAVED`, or the account wiki's id. */
export const resolveWiki = async (param: string | null, client: WikiClient | null) => {
  if (!param) return UNSAVED;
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
 * /try used before there were account wikis. */
export const storageKey = (wiki: string, record: Record) =>
  wiki === UNSAVED || record === "secrets" ? record : `${wiki}/${record}`;

export type Storage = {
  get: (key: string) => Promise<unknown>;
  put: (key: string, value: unknown) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

/** After Save to account: the unsaved wiki becomes the account wiki `id`. */
export const moveUnsavedWiki = async (storage: Storage, id: string) => {
  for (const record of ["files", "approval", "db"] as const) {
    const value = await storage.get(storageKey(UNSAVED, record));
    if (value === undefined) continue;
    await storage.put(storageKey(id, record), value);
    await storage.remove(storageKey(UNSAVED, record));
  }
};

/** Where the web app opens the account wiki `id`. */
export const accountWikiUrl = async (id: string, client: WikiClient) => {
  const row = (await myWikis(client)).find((wiki) => wiki.wiki_id === id);
  return row?.owner_username ? `/app/?wiki=${row.owner_username}/${row.slug}` : `/app/?wiki=${id}`;
};

/** After Save to account: the worker moves the wiki's records (`move`),
 * then the page reopens on the account wiki's address. */
export const switchToAccountWiki = async (
  id: string,
  move: (id: string) => Promise<void>,
  client: WikiClient,
  go: (url: string) => Promise<void>,
) => {
  await move(id);
  await go(await accountWikiUrl(id, client));
};

type Status = {
  signedIn: boolean;
  keysReady: boolean;
  linkedWikiId: string | null;
};

/** An account wiki opened in this browser for the first time is joined once
 * the user is signed in with keys; its tiddlers then arrive by sync. */
export const shouldJoin = (wiki: string, status: Status | null) =>
  wiki !== UNSAVED && !!status?.signedIn && status.keysReady && status.linkedWikiId === null;
