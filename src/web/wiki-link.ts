// Opens the wiki that the page's address names, or says why it cannot.
import { GoogleIcon } from "../components/google-icon";
import { type OAuthClient, startGoogleSignIn } from "../sync/oauth";
import { browserWikiName } from "./browser-wikis";
import {
  isBrowserWiki,
  isSaved,
  OpenWikiError,
  resolveWiki,
  type Storage,
  storageKey,
  UNSAVED,
  type WikiClient,
  wikiParam,
} from "./open-wiki";
import { type Problem, showProblem } from "./StartProblem";
import { idbStorage } from "./wiki-storage";

type Browser = { storage: Pick<Storage, "get" | "has">; go: (url: string) => void };

/** Where localStorage keeps the id behind <owner>/<slug>, so a wiki kept in this browser opens offline. */
const idKey = (address: string) => `tiddly:wiki-id:${address}`;

const rememberId = (address: string, id: string) => {
  try {
    localStorage.setItem(idKey(address), id);
  } catch (error) {
    console.error("[tiddly] could not remember the wiki's address", error);
  }
};

/** The wiki's id, or the reason that it cannot open. */
const findWiki = async (search: string, client: WikiClient | null, storage: Browser["storage"]) => {
  const param = wikiParam(search);
  if (!param && new URLSearchParams(search).get("wiki")) return "not-here" as const;
  const kept = (id: string) => isSaved(storage, storageKey(id, "files")).catch(() => false);
  const named = param?.toLowerCase() ?? UNSAVED;
  if (param && (await kept(named))) return { id: named };
  // Not on this browser's list either: it is another browser's, deleted, or in an account by now.
  if (param && isBrowserWiki(named) && !browserWikiName(localStorage, named)) return "not-here" as const;
  try {
    const id = await resolveWiki(param, client);
    if (param?.includes("/")) rememberId(param, id);
    return { id };
  } catch (error) {
    if (!(error instanceof OpenWikiError)) throw error;
    const id = param && localStorage.getItem(idKey(param));
    if (error.reason === "unreachable" && id && (await kept(id))) return { id };
    return error.reason;
  }
};

export const openWikiLink = (
  search: string,
  client: (WikiClient & OAuthClient) | null,
  { storage, go }: Browser = { storage: idbStorage, go: (url) => window.location.assign(url) },
) => {
  const address = new URLSearchParams(search).get("wiki") ?? "";
  const wiki = address.includes("/") ? address : "this wiki";
  const seeWikis = { label: "See your wikis", run: () => go("/dashboard/") };

  return new Promise<string>((resolve, reject) => {
    const open = async () => {
      const found = await findWiki(search, client, storage);
      if (typeof found === "string") return showProblem(problems()[found]);
      showProblem(null);
      resolve(found.id);
    };
    const problems = (): Record<"not-here" | OpenWikiError["reason"], Problem> => ({
      "signed-out": {
        title: `Sign in to open ${wiki}`,
        text: "This wiki is kept in a Tiddly account. Sign in with the account that has it.",
        action: {
          label: "Continue with Google",
          icon: GoogleIcon,
          run: () =>
            client ? startGoogleSignIn(client, async (url) => go(url), window.location.href) : seeWikis.run(),
        },
      },
      "no-access": {
        title: `This account cannot open ${wiki}`,
        text: "Check the address, or ask the owner of the wiki to invite you.",
        action: seeWikis,
      },
      unreachable: {
        title: navigator.onLine ? "Tiddly cannot reach your account" : "You are offline",
        text: `Tiddly needs the internet to open ${wiki}, because this browser does not keep a copy of it yet.`,
        action: { label: "Try again", run: open },
      },
      "not-here": {
        title: "This wiki is not in this browser",
        text: "Check the address. A wiki that is not saved to an account opens only in the browser that made it.",
        action: seeWikis,
        other: { label: "Open this browser's wiki", run: () => go(import.meta.env.BASE_URL) },
      },
    });
    open().catch(reject);
  });
};
