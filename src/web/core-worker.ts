// Web Worker entry: hosts the wasm core (core-host.ts). Started by entry.tsx.
import { RELOAD_KEYS, serveCore } from "./core-host";
import { loadWebCore } from "./load-core";
import { titleNewWiki } from "./browser-wikis";
import { deleteWiki, isSaved, moveBrowserWiki, storageKey } from "./open-wiki";
import { idbStorage, loadSaved, saveWiki } from "./wiki-storage";

// The app's tsconfig has no webworker lib; type the worker scope by hand.
const scope = self as unknown as Pick<Worker, "postMessage" | "addEventListener"> & {
  name: string;
};

// entry.tsx names the worker with the site's base (e.g. /web/), the wiki to
// open and, for a wiki made with New wiki…, its name.
const opened = JSON.parse(scope.name) as { base: string; wiki: string; name?: string };
let wiki = opened.wiki;
const load = async () => {
  const fresh = !(await isSaved(idbStorage, storageKey(wiki, "files")));
  const core = await loadWebCore(opened.base, loadSaved(wiki));
  if (fresh && opened.name) titleNewWiki(core, opened.name);
  return core;
};
// Tabs share the device keys: the tab that changes them tells the others.
const keysChanged = new BroadcastChannel("tiddly-device-keys");
const handle = serveCore(
  load,
  async (saved) => {
    await saveWiki(wiki)(saved);
    if (saved.secrets) keysChanged.postMessage("changed");
  },
  async (wikiId) => {
    await moveBrowserWiki(idbStorage, wiki, wikiId);
    wiki = wikiId;
  },
  () => loadSaved(wiki)("secrets"),
  () => deleteWiki(idbStorage, wiki),
);

keysChanged.addEventListener("message", async () => {
  const { error } = await handle({ id: 0, cmd: RELOAD_KEYS, args: "{}" });
  if (error) console.error("[tiddly] could not take the device keys from another tab", error);
});

scope.addEventListener("message", async (event: MessageEvent) => {
  scope.postMessage(await handle(event.data));
});
