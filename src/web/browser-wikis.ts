// The wikis this browser keeps in IndexedDB that are not in an account: the
// unsaved wiki that opens without a ?wiki=, and each wiki made with New wiki…. localStorage
// keeps their names; their records are under their ids (open-wiki.ts).
import { BROWSER_WIKI_PREFIX, isBrowserWiki, type Storage, storageKey, UNSAVED, wikiUrl } from "./open-wiki";

export type BrowserWiki = { id: string; name: string };
type Registry = Pick<typeof localStorage, "getItem" | "setItem">;

const KEY = "tiddly:browser-wikis";
const UNSAVED_NAME = "Unsaved wiki";

const saved = (store: Registry): BrowserWiki[] => {
  try {
    const list: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
    return Array.isArray(list)
      ? list.filter((w): w is BrowserWiki => typeof w?.id === "string" && typeof w?.name === "string")
      : [];
  } catch {
    return [];
  }
};

/** The unsaved wiki, then the wikis made with New wiki…, oldest first. */
export const browserWikis = (store: Registry): BrowserWiki[] => [{ id: UNSAVED, name: UNSAVED_NAME }, ...saved(store)];

/** Registers a new browser wiki and returns its id. Its records are made
 * when it first opens. */
export const addBrowserWiki = (store: Registry, name: string, uuid: string = crypto.randomUUID()) => {
  const id = `${BROWSER_WIKI_PREFIX}${uuid}`;
  store.setItem(KEY, JSON.stringify([...saved(store), { id, name: name.trim() || "New wiki" }]));
  return id;
};

/** After Save to account: the wiki is the account's now. */
export const removeBrowserWiki = (store: Registry, id: string) =>
  store.setItem(KEY, JSON.stringify(saved(store).filter((w) => w.id !== id)));

export const browserWikiName = (store: Registry, id: string) => saved(store).find((w) => w.id === id)?.name;

export const browserWikiUrl = (id: string) => (id === UNSAVED ? import.meta.env.BASE_URL : wikiUrl(id));

/** False only for a local- wiki that is neither on this browser's list nor in
 * its storage. Opening that would show a blank wiki that looks like lost notes. */
export const hasBrowserWiki = async (param: string | null, store: Registry, storage: Pick<Storage, "get">) => {
  const id = param?.toLowerCase() ?? UNSAVED;
  if (id === UNSAVED || !isBrowserWiki(id) || browserWikiName(store, id) !== undefined) return true;
  return (await storage.get(storageKey(id, "files"))) !== undefined;
};

/** A browser wiki with no saved records yet starts as a fresh core; this
 * gives it the name it was made under. */
export const titleNewWiki = (core: { invoke: (cmd: string, args: string) => string }, name: string) =>
  core.invoke(
    "tw_put_tiddler",
    JSON.stringify({ title: "$:/SiteTitle", fields: { title: "$:/SiteTitle", text: name } }),
  );
